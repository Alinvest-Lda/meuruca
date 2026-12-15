-- M2: append-only, auditable fuel corrections.
-- Original fuel rows remain immutable. Effective values are exposed through
-- a security-invoker view so operational reports never add original + correction.

create table public.fleet_fuel_record_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  fuel_record_id uuid not null references public.fleet_fuel_records(id) on delete restrict,
  corrected_filled_at timestamptz not null,
  corrected_odometer_reading numeric(12,1) not null check (corrected_odometer_reading >= 0),
  corrected_fuel_type text not null check (corrected_fuel_type in ('petrol','diesel','electric','lpg','other')),
  corrected_litres numeric(12,3) not null check (corrected_litres > 0 and corrected_litres <= 10000),
  corrected_unit_price numeric(14,2) not null check (corrected_unit_price > 0),
  corrected_station_name text,
  corrected_is_full_tank boolean not null,
  corrected_receipt_reference text,
  corrected_notes text,
  is_voided boolean not null default false,
  reason text not null check (length(trim(reason)) between 5 and 500),
  corrected_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp()
);

create index fleet_fuel_corrections_record_date_idx
  on public.fleet_fuel_record_corrections(fuel_record_id, created_at desc, id desc);
create index fleet_fuel_corrections_org_date_idx
  on public.fleet_fuel_record_corrections(organization_id, created_at desc);

create or replace function public.guard_fleet_fuel_correction_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Fuel corrections are append-only and cannot be changed or deleted';
end;
$$;
revoke all on function public.guard_fleet_fuel_correction_immutable() from public, anon, authenticated;
create trigger fleet_fuel_correction_immutable
  before update or delete on public.fleet_fuel_record_corrections
  for each row execute function public.guard_fleet_fuel_correction_immutable();

alter table public.fleet_fuel_record_corrections enable row level security;
grant select on public.fleet_fuel_record_corrections to authenticated;
grant all on public.fleet_fuel_record_corrections to service_role;

create policy fleet_fuel_corrections_read
  on public.fleet_fuel_record_corrections
  for select to authenticated
  using (
    private.has_fleet_app_access(organization_id)
    and private.can_access_fleet_vehicle(
      organization_id,
      (select f.vehicle_id from public.fleet_fuel_records f where f.id = fuel_record_id)
    )
  );

create or replace function public.correct_fleet_fuel_record(
  p_fuel_record_id uuid,
  p_reason text,
  p_corrected_filled_at timestamptz,
  p_corrected_odometer_reading numeric,
  p_corrected_fuel_type text,
  p_corrected_litres numeric,
  p_corrected_unit_price numeric,
  p_corrected_station_name text,
  p_corrected_is_full_tank boolean,
  p_corrected_receipt_reference text,
  p_corrected_notes text,
  p_is_voided boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record public.fleet_fuel_records%rowtype;
  v_user_id uuid := auth.uid();
  v_correction_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication is required';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 or length(trim(p_reason)) > 500 then
    raise exception 'A correction reason between 5 and 500 characters is required';
  end if;
  if p_corrected_filled_at is null
    or p_corrected_odometer_reading is null or p_corrected_odometer_reading < 0
    or p_corrected_fuel_type is null or p_corrected_fuel_type not in ('petrol','diesel','electric','lpg','other')
    or p_corrected_litres is null or p_corrected_litres <= 0 or p_corrected_litres > 10000
    or p_corrected_unit_price is null or p_corrected_unit_price <= 0
    or p_corrected_is_full_tank is null then
    raise exception 'Corrected fuel values are invalid';
  end if;

  select * into v_record
  from public.fleet_fuel_records
  where id = p_fuel_record_id
  for update;

  if not found then
    raise exception 'Fuel record was not found';
  end if;
  if not private.has_fleet_app_access(v_record.organization_id)
    or not private.has_org_role(
      v_record.organization_id,
      array['owner','admin','manager']::public.organization_role[]
    ) then
    raise exception 'Insufficient permission to correct this fuel record';
  end if;

  -- Serialize corrections for the same vehicle before checking chronology.
  perform 1 from public.fleet_vehicles
  where id = v_record.vehicle_id
  for update;

  -- Preserve odometer chronology against all other fills for this vehicle.
  if exists (
    select 1 from public.fleet_fuel_records f
    where f.organization_id = v_record.organization_id
      and f.vehicle_id = v_record.vehicle_id
      and f.id <> v_record.id
      and not exists (select 1 from public.fleet_fuel_record_corrections cx where cx.fuel_record_id = f.id)
      and (
        (f.filled_at < p_corrected_filled_at and f.odometer_reading > p_corrected_odometer_reading)
        or (f.filled_at > p_corrected_filled_at and f.odometer_reading < p_corrected_odometer_reading)
      )
  ) or exists (
    select 1 from (
      select distinct on (c.fuel_record_id)
        c.fuel_record_id, c.corrected_filled_at, c.corrected_odometer_reading, c.is_voided
      from public.fleet_fuel_record_corrections c
      where c.organization_id = v_record.organization_id
        and c.fuel_record_id <> v_record.id
      order by c.fuel_record_id, c.created_at desc, c.id desc
    ) latest
    join public.fleet_fuel_records f on f.id = latest.fuel_record_id
    where f.vehicle_id = v_record.vehicle_id
      and not latest.is_voided
      and (
        (latest.corrected_filled_at < p_corrected_filled_at and latest.corrected_odometer_reading > p_corrected_odometer_reading)
        or (latest.corrected_filled_at > p_corrected_filled_at and latest.corrected_odometer_reading < p_corrected_odometer_reading)
      )
  ) then
    raise exception 'Corrected odometer conflicts with the vehicle fuel history';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_record.organization_id::text, 0));

  if nullif(trim(coalesce(p_corrected_receipt_reference, '')), '') is not null
    and exists (
      select 1
      from public.fleet_fuel_records f
      where f.organization_id = v_record.organization_id
        and f.id <> v_record.id
        and lower(trim(coalesce(f.receipt_reference, ''))) = lower(trim(p_corrected_receipt_reference))
        and lower(trim(coalesce(f.station_name, ''))) = lower(trim(coalesce(p_corrected_station_name, '')))
        and not exists (
          select 1 from public.fleet_fuel_record_corrections c
          where c.fuel_record_id = f.id
        )
      union all
      select 1
      from (
        select distinct on (c.fuel_record_id) c.*
        from public.fleet_fuel_record_corrections c
        join public.fleet_fuel_records f on f.id = c.fuel_record_id
        where c.organization_id = v_record.organization_id
          and f.id <> v_record.id
        order by c.fuel_record_id, c.created_at desc, c.id desc
      ) c
      where not c.is_voided
        and lower(trim(coalesce(c.corrected_receipt_reference, ''))) = lower(trim(p_corrected_receipt_reference))
        and lower(trim(coalesce(c.corrected_station_name, ''))) = lower(trim(coalesce(p_corrected_station_name, '')))
    ) then
    raise exception 'This receipt reference is already registered for this station';
  end if;

  insert into public.fleet_fuel_record_corrections (
    organization_id, fuel_record_id, corrected_filled_at,
    corrected_odometer_reading, corrected_fuel_type, corrected_litres,
    corrected_unit_price, corrected_station_name, corrected_is_full_tank,
    corrected_receipt_reference, corrected_notes, is_voided, reason, corrected_by
  ) values (
    v_record.organization_id, v_record.id, p_corrected_filled_at,
    p_corrected_odometer_reading, p_corrected_fuel_type, p_corrected_litres,
    p_corrected_unit_price, nullif(trim(p_corrected_station_name), ''),
    p_corrected_is_full_tank, nullif(trim(p_corrected_receipt_reference), ''),
    nullif(trim(p_corrected_notes), ''), coalesce(p_is_voided, false),
    trim(p_reason), v_user_id
  ) returning id into v_correction_id;

  return v_correction_id;
end;
$$;

revoke all on function public.correct_fleet_fuel_record(
  uuid,text,timestamptz,numeric,text,numeric,numeric,text,boolean,text,text,boolean
) from public, anon;
grant execute on function public.correct_fleet_fuel_record(
  uuid,text,timestamptz,numeric,text,numeric,numeric,text,boolean,text,text,boolean
) to authenticated;

create or replace view public.fleet_fuel_records_effective
with (security_invoker = true)
as
select
  f.id,
  f.organization_id,
  f.vehicle_id,
  f.driver_id,
  case when c.id is not null then c.corrected_filled_at else f.filled_at end as filled_at,
  case when c.id is not null then c.corrected_odometer_reading else f.odometer_reading end as odometer_reading,
  case when c.id is not null then c.corrected_fuel_type else f.fuel_type end as fuel_type,
  case when c.id is not null then c.corrected_litres else f.litres end as litres,
  case when c.id is not null then c.corrected_unit_price else f.unit_price end as unit_price,
  round(coalesce(c.corrected_litres, f.litres) * coalesce(c.corrected_unit_price, f.unit_price), 2) as total_amount,
  case when c.id is not null then c.corrected_station_name else f.station_name end as station_name,
  case when c.id is not null then c.corrected_is_full_tank else f.is_full_tank end as is_full_tank,
  case when c.id is not null then c.corrected_receipt_reference else f.receipt_reference end as receipt_reference,
  case when c.id is not null then c.corrected_notes else f.notes end as notes,
  f.created_at,
  coalesce(c.is_voided, false) as is_voided,
  c.reason as correction_reason,
  c.created_at as corrected_at
from public.fleet_fuel_records f
left join lateral (
  select c.*
  from public.fleet_fuel_record_corrections c
  where c.fuel_record_id = f.id
  order by c.created_at desc, c.id desc
  limit 1
) c on true;

create or replace function public.validate_fleet_fuel_odometer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vehicle_org uuid;
  v_last_odometer numeric(12,1);
begin
  select organization_id into v_vehicle_org
  from public.fleet_vehicles where id = new.vehicle_id for update;
  if v_vehicle_org is distinct from new.organization_id then
    raise exception 'Fuel vehicle does not belong to the supplied organization';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.organization_id::text, 0));

  if nullif(trim(coalesce(new.receipt_reference, '')), '') is not null
    and exists (
      select 1 from public.fleet_fuel_records_effective f
      where f.organization_id = new.organization_id
        and not f.is_voided
        and lower(trim(coalesce(f.receipt_reference, ''))) = lower(trim(new.receipt_reference))
        and lower(trim(coalesce(f.station_name, ''))) = lower(trim(coalesce(new.station_name, '')))
    ) then
    raise exception 'This receipt reference is already registered for this station';
  end if;

  select max(odometer_reading) into v_last_odometer
  from public.fleet_fuel_records_effective
  where vehicle_id = new.vehicle_id and organization_id = new.organization_id and not is_voided;
  if v_last_odometer is not null and new.odometer_reading < v_last_odometer then
    raise exception 'Fuel odometer cannot be lower than the effective previous reading';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_fleet_fuel_odometer() from public, anon, authenticated;

grant select on public.fleet_fuel_records_effective to authenticated, service_role;

comment on table public.fleet_fuel_record_corrections is
  'Append-only full-snapshot corrections for immutable fuel records. Latest correction defines effective values; voiding excludes the record from operational totals.';
comment on view public.fleet_fuel_records_effective is
  'Effective fuel values with latest correction applied exactly once; voided records remain visible for audit but must be excluded from totals.';
