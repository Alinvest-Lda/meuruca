-- Auditable lifecycle and profile changes for fleet vehicles and drivers.
create table public.fleet_entity_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  entity_type text not null check (entity_type in ('vehicle','driver')),
  entity_id uuid not null,
  action text not null check (action in ('created','profile_updated','status_changed')),
  old_values jsonb,
  new_values jsonb,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);
create index fleet_entity_history_org_entity_idx
  on public.fleet_entity_history(organization_id,entity_type,entity_id,changed_at desc,id);
alter table public.fleet_entity_history enable row level security;
grant select on public.fleet_entity_history to authenticated;
grant all on public.fleet_entity_history to service_role;
create policy fleet_entity_history_read on public.fleet_entity_history
  for select to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create or replace function public.audit_fleet_entity_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_id uuid;
  v_action text;
  v_old jsonb;
  v_new jsonb;
  v_actor uuid;
begin
  v_org := new.organization_id;
  v_id := new.id;
  v_actor := auth.uid();
  if tg_op = 'INSERT' then
    v_action := 'created';
    v_new := to_jsonb(new) - 'created_by';
  else
    v_old := to_jsonb(old) - 'created_by';
    v_new := to_jsonb(new) - 'created_by';
    if (v_old - 'updated_at') = (v_new - 'updated_at') then
      return new;
    end if;
    if old.status is distinct from new.status then
      v_action := 'status_changed';
    else
      v_action := 'profile_updated';
    end if;
  end if;
  insert into public.fleet_entity_history(
    organization_id,entity_type,entity_id,action,old_values,new_values,changed_by
  ) values (
    v_org, case when tg_table_name='fleet_vehicles' then 'vehicle' else 'driver' end,
    v_id,v_action,v_old,v_new,v_actor
  );
  return new;
end;
$$;
revoke all on function public.audit_fleet_entity_lifecycle() from public,anon,authenticated;

create or replace function public.guard_fleet_vehicle_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if not (
      (old.status='active' and new.status in ('inactive','maintenance'))
      or (old.status='maintenance' and new.status in ('active','inactive'))
      or (old.status='inactive' and new.status in ('active','maintenance'))
    ) then
      raise exception 'Invalid vehicle lifecycle transition';
    end if;
    if new.status='inactive' and exists (
      select 1 from public.fleet_vehicle_assignments a
      where a.vehicle_id=new.id and a.organization_id=new.organization_id and a.status='active'
    ) then
      raise exception 'Close the active vehicle assignment before deactivating this vehicle';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_fleet_vehicle_lifecycle() from public,anon,authenticated;

create or replace function public.guard_fleet_driver_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if not (
      (old.status='active' and new.status in ('inactive','suspended'))
      or (old.status='inactive' and new.status in ('active','suspended'))
      or (old.status='suspended' and new.status in ('active','inactive'))
    ) then
      raise exception 'Invalid driver lifecycle transition';
    end if;
    if new.status <> 'active' and exists (
      select 1 from public.fleet_vehicle_assignments a
      where a.driver_id=new.id and a.organization_id=new.organization_id and a.status='active'
    ) then
      raise exception 'Close the active driver assignment before changing this driver status';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_fleet_driver_lifecycle() from public,anon,authenticated;

create trigger fleet_vehicle_lifecycle_guard
  before update of status on public.fleet_vehicles
  for each row execute function public.guard_fleet_vehicle_lifecycle();
create trigger fleet_driver_lifecycle_guard
  before update of status on public.fleet_drivers
  for each row execute function public.guard_fleet_driver_lifecycle();
create trigger fleet_vehicle_history
  after insert or update on public.fleet_vehicles
  for each row execute function public.audit_fleet_entity_lifecycle();
create trigger fleet_driver_history
  after insert or update on public.fleet_drivers
  for each row execute function public.audit_fleet_entity_lifecycle();

comment on table public.fleet_entity_history is 'Append-only audit trail for vehicle and driver creation, profile edits and lifecycle status changes.';
