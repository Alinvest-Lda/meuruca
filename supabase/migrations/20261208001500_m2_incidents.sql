-- M2: incident register with tenant-safe references and controlled resolution.
create table public.fleet_incidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  vehicle_id uuid not null references public.fleet_vehicles(id) on delete restrict,
  driver_id uuid references public.fleet_drivers(id) on delete restrict,
  incident_type text not null check (incident_type in ('accident','damage','breakdown','theft','traffic_fine','safety','other')),
  severity text not null default 'medium' check (severity in ('low','medium','high','critical')),
  status text not null default 'reported' check (status in ('reported','investigating','resolved','closed')),
  occurred_at timestamptz not null,
  location_label text,
  description text not null check (length(trim(description)) between 5 and 3000),
  people_involved text,
  evidence_reference text,
  resolution_notes text,
  resolved_at timestamptz,
  reported_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (resolved_at is null or resolved_at >= occurred_at),
  check (status not in ('resolved','closed') or (resolved_at is not null and length(trim(coalesce(resolution_notes,''))) >= 3))
);
create index fleet_incidents_org_occurred_idx
  on public.fleet_incidents(organization_id, occurred_at desc, id);
create index fleet_incidents_vehicle_status_idx
  on public.fleet_incidents(organization_id, vehicle_id, status, occurred_at desc);

create or replace function public.validate_fleet_incident_references()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vehicle_org uuid;
  v_driver_org uuid;
begin
  select organization_id into v_vehicle_org
  from public.fleet_vehicles where id = new.vehicle_id;
  if v_vehicle_org is distinct from new.organization_id then
    raise exception 'Incident vehicle does not belong to the supplied organization';
  end if;
  if new.driver_id is not null then
    select organization_id into v_driver_org
    from public.fleet_drivers where id = new.driver_id;
    if v_driver_org is distinct from new.organization_id then
      raise exception 'Incident driver does not belong to the supplied organization';
    end if;
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null and new.reported_by is distinct from auth.uid() then
    raise exception 'Incident reporter must match the authenticated user';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_fleet_incident_references() from public, anon, authenticated;

create or replace function public.guard_fleet_incident_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'closed' then
    raise exception 'Closed incidents cannot be changed';
  end if;

  -- Incident identity and occurrence facts are historical and cannot be
  -- rewritten after reporting, even while the investigation is open.
  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.vehicle_id is distinct from old.vehicle_id
     or new.driver_id is distinct from old.driver_id
     or new.incident_type is distinct from old.incident_type
     or new.occurred_at is distinct from old.occurred_at
     or new.reported_by is distinct from old.reported_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Incident identity and occurrence details are immutable';
  end if;

  if old.status = 'resolved' then
    if new.status <> 'closed'
       or (to_jsonb(new) - 'status' - 'updated_at')
          is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'A resolved incident can only be closed without changing its details';
    end if;
  elsif new.status <> old.status and not (
    (old.status = 'reported' and new.status in ('investigating','resolved'))
    or (old.status = 'investigating' and new.status = 'resolved')
  ) then
    raise exception 'Invalid incident status transition';
  end if;

  if new.status in ('resolved','closed') then
    if length(trim(coalesce(new.resolution_notes,''))) < 3 then
      raise exception 'Resolution notes are required';
    end if;
    if new.resolved_at is null then new.resolved_at := now(); end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_fleet_incident_transition() from public, anon, authenticated;

create trigger fleet_incident_reference_guard
  before insert or update of organization_id, vehicle_id, driver_id, reported_by
  on public.fleet_incidents for each row
  execute function public.validate_fleet_incident_references();
create trigger fleet_incident_transition_guard
  before update on public.fleet_incidents for each row
  execute function public.guard_fleet_incident_transition();

alter table public.fleet_incidents enable row level security;
grant select, insert, update on public.fleet_incidents to authenticated;
grant all on public.fleet_incidents to service_role;

create policy fleet_incidents_read on public.fleet_incidents
  for select to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.can_access_fleet_vehicle(organization_id, vehicle_id));
create policy fleet_incidents_manage on public.fleet_incidents
  for all to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

comment on table public.fleet_incidents is 'Tenant-scoped operational incidents with controlled resolution and optional evidence reference.';
