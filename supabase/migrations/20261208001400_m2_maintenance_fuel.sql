-- M2: dedicated maintenance and fuel records.
-- Operational cost records remain separate from the accounting ledger and
-- from generic financial attributions to prevent accidental double counting.

create table public.fleet_maintenance_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  vehicle_id uuid not null references public.fleet_vehicles(id) on delete restrict,
  order_type text not null check (order_type in ('preventive','corrective')),
  status text not null default 'planned' check (status in ('planned','in_progress','completed','cancelled')),
  title text not null check (length(trim(title)) between 3 and 180),
  description text,
  supplier_name text,
  odometer_reading numeric(12,1) check (odometer_reading is null or odometer_reading >= 0),
  scheduled_date date,
  opened_at timestamptz,
  completed_at timestamptz,
  cost_amount numeric(14,2) not null default 0 check (cost_amount >= 0),
  currency text not null default 'MZN' check (currency = 'MZN'),
  next_service_odometer numeric(12,1) check (next_service_odometer is null or next_service_odometer >= 0),
  next_service_date date,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (completed_at is null or opened_at is null or completed_at >= opened_at),
  check (status <> 'completed' or completed_at is not null)
);

create index fleet_maintenance_org_vehicle_date_idx
  on public.fleet_maintenance_orders(organization_id, vehicle_id, created_at desc);
create index fleet_maintenance_due_idx
  on public.fleet_maintenance_orders(organization_id, status, next_service_date)
  where status = 'completed';

create or replace function public.guard_fleet_maintenance_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('completed','cancelled') then
    raise exception 'Closed maintenance orders cannot be changed';
  end if;

  -- Timestamps are controlled by the workflow, not editable form fields.
  if new.opened_at is distinct from old.opened_at
     and not (old.status = 'planned' and new.status = 'in_progress') then
    raise exception 'Maintenance opening timestamp is system controlled';
  end if;
  if new.completed_at is distinct from old.completed_at
     and not (old.status = 'in_progress' and new.status = 'completed') then
    raise exception 'Maintenance completion timestamp is system controlled';
  end if;

  -- Ordinary edits to an open order must not be mistaken for a status
  -- transition. Validate the workflow only when the status actually changes.
  if new.status is distinct from old.status then
    if not (
      (old.status = 'planned' and new.status in ('in_progress','cancelled'))
      or (old.status = 'in_progress' and new.status in ('completed','cancelled'))
    ) then
      raise exception 'Invalid maintenance order status transition';
    end if;
    if new.status = 'in_progress' then
      new.opened_at := coalesce(new.opened_at, now());
    end if;
    if new.status = 'completed' then
      new.opened_at := coalesce(old.opened_at, now());
      new.completed_at := now();
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_fleet_maintenance_transition() from public, anon, authenticated;
create trigger fleet_maintenance_status_guard
  before update on public.fleet_maintenance_orders
  for each row execute function public.guard_fleet_maintenance_transition();

create table public.fleet_fuel_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  vehicle_id uuid not null references public.fleet_vehicles(id) on delete restrict,
  driver_id uuid references public.fleet_drivers(id) on delete restrict,
  filled_at timestamptz not null default now(),
  odometer_reading numeric(12,1) not null check (odometer_reading >= 0),
  fuel_type text not null default 'diesel' check (fuel_type in ('petrol','diesel','electric','lpg','other')),
  litres numeric(12,3) not null check (litres > 0 and litres <= 10000),
  unit_price numeric(14,2) not null check (unit_price > 0),
  total_amount numeric(14,2) generated always as (round(litres * unit_price, 2)) stored,
  station_name text,
  is_full_tank boolean not null default false,
  receipt_reference text,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index fleet_fuel_org_vehicle_date_idx
  on public.fleet_fuel_records(organization_id, vehicle_id, filled_at desc);
create index fleet_fuel_vehicle_odometer_idx
  on public.fleet_fuel_records(vehicle_id, odometer_reading);

-- Serialize inserts per vehicle and reject odometer regressions even when
-- two operators register fills concurrently.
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

  select max(odometer_reading) into v_last_odometer
  from public.fleet_fuel_records
  where vehicle_id = new.vehicle_id and organization_id = new.organization_id;
  if v_last_odometer is not null and new.odometer_reading < v_last_odometer then
    raise exception 'Fuel odometer cannot be lower than the previous recorded reading';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_fleet_fuel_odometer() from public, anon, authenticated;
create trigger fleet_fuel_odometer_guard
  before insert on public.fleet_fuel_records
  for each row execute function public.validate_fleet_fuel_odometer();

create or replace function public.validate_fleet_operational_vehicle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vehicle_org uuid;
  v_driver_org uuid;
  v_driver_id uuid;
begin
  select organization_id into v_vehicle_org
  from public.fleet_vehicles where id = new.vehicle_id;
  if v_vehicle_org is distinct from new.organization_id then
    raise exception 'Vehicle does not belong to the supplied organization';
  end if;

  -- The trigger is shared by two tables; NEW is a generic record and
  -- direct NEW.driver_id access fails for maintenance rows.
  if tg_table_name = 'fleet_fuel_records' then
    v_driver_id := nullif(to_jsonb(new)->>'driver_id', '')::uuid;
    if v_driver_id is not null then
      select organization_id into v_driver_org
      from public.fleet_drivers where id = v_driver_id;
      if v_driver_org is distinct from new.organization_id then
        raise exception 'Driver does not belong to the supplied organization';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.validate_fleet_operational_vehicle() from public, anon, authenticated;

create trigger fleet_maintenance_vehicle_guard
  before insert or update of organization_id, vehicle_id
  on public.fleet_maintenance_orders
  for each row execute function public.validate_fleet_operational_vehicle();
create trigger fleet_fuel_vehicle_guard
  before insert or update of organization_id, vehicle_id, driver_id
  on public.fleet_fuel_records
  for each row execute function public.validate_fleet_operational_vehicle();

create or replace function public.guard_fleet_fuel_record_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Fuel records cannot be deleted; use an auditable correction workflow';
  end if;
  if new.id is distinct from old.id
    or new.organization_id is distinct from old.organization_id
    or new.vehicle_id is distinct from old.vehicle_id
    or new.driver_id is distinct from old.driver_id
    or new.filled_at is distinct from old.filled_at
    or new.odometer_reading is distinct from old.odometer_reading
    or new.fuel_type is distinct from old.fuel_type
    or new.litres is distinct from old.litres
    or new.unit_price is distinct from old.unit_price
    or new.station_name is distinct from old.station_name
    or new.is_full_tank is distinct from old.is_full_tank
    or new.receipt_reference is distinct from old.receipt_reference
    or new.notes is distinct from old.notes
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at then
    raise exception 'Fuel record details are immutable';
  end if;
  raise exception 'Fuel records are immutable; register a correcting record';
end;
$$;
revoke all on function public.guard_fleet_fuel_record_mutation() from public, anon, authenticated;
create trigger fleet_fuel_record_immutable
  before update or delete on public.fleet_fuel_records
  for each row execute function public.guard_fleet_fuel_record_mutation();

alter table public.fleet_maintenance_orders enable row level security;
alter table public.fleet_fuel_records enable row level security;

grant select, insert, update on public.fleet_maintenance_orders to authenticated;
grant select, insert on public.fleet_fuel_records to authenticated;
grant all on public.fleet_maintenance_orders, public.fleet_fuel_records to service_role;

create policy fleet_maintenance_read on public.fleet_maintenance_orders
  for select to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.can_access_fleet_vehicle(organization_id, vehicle_id));
create policy fleet_maintenance_manage on public.fleet_maintenance_orders
  for all to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create policy fleet_fuel_read on public.fleet_fuel_records
  for select to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.can_access_fleet_vehicle(organization_id, vehicle_id));
create policy fleet_fuel_manage on public.fleet_fuel_records
  for insert to authenticated
  with check (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

comment on table public.fleet_maintenance_orders is 'Operational maintenance work orders and next-service targets; not an accounting ledger.';
comment on table public.fleet_fuel_records is 'Immutable fuel fill records with generated total; dedicated operational records, not generic financial attributions.';
