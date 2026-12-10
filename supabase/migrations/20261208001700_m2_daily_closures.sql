-- M2 persisted daily operational closes. No automatic financial posting.
create table public.fleet_daily_closures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  close_date date not null,
  status text not null default 'closed' check (status in ('closed','reopened')),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  discrepancy_snapshot jsonb not null default '[]'::jsonb
    check (jsonb_typeof(discrepancy_snapshot) = 'array'),
  notes text,
  closed_by uuid not null references auth.users(id),
  closed_at timestamptz not null default now(),
  reopened_by uuid references auth.users(id),
  reopened_at timestamptz,
  reopen_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, close_date),
  check (
    (status = 'closed' and reopened_by is null and reopened_at is null and reopen_reason is null)
    or
    (status = 'reopened' and reopened_by is not null and reopened_at is not null
      and length(trim(coalesce(reopen_reason,''))) >= 3)
  ),
  check (notes is null or length(notes) <= 2000)
);
create index fleet_daily_closures_org_date_idx
  on public.fleet_daily_closures(organization_id, close_date desc);

create table public.fleet_daily_closure_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  closure_id uuid not null references public.fleet_daily_closures(id) on delete restrict,
  event_type text not null check (event_type in ('closed','reopened')),
  reason text,
  actor_id uuid not null references auth.users(id),
  occurred_at timestamptz not null default now()
);
create index fleet_daily_closure_events_closure_idx
  on public.fleet_daily_closure_events(organization_id,closure_id,occurred_at desc);

alter table public.fleet_daily_closures enable row level security;
alter table public.fleet_daily_closure_events enable row level security;
grant select on public.fleet_daily_closures, public.fleet_daily_closure_events to authenticated;
grant select on public.fleet_daily_closures, public.fleet_daily_closure_events to service_role;
revoke insert, update, delete on public.fleet_daily_closures, public.fleet_daily_closure_events from anon, authenticated, service_role;

create policy fleet_daily_closures_read on public.fleet_daily_closures
  for select to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));
create policy fleet_daily_closure_events_read on public.fleet_daily_closure_events
  for select to authenticated
  using (private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create or replace function public.close_fleet_daily_closure(
  p_organization_id uuid,
  p_close_date date,
  p_summary jsonb,
  p_discrepancy_snapshot jsonb default '[]'::jsonb,
  p_notes text default null
)
returns public.fleet_daily_closures
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.fleet_daily_closures;
  v_result public.fleet_daily_closures;
begin
  if v_actor is null
    or not private.has_fleet_app_access(p_organization_id)
    or not private.has_org_role(p_organization_id,array['owner','admin','manager']::public.organization_role[]) then
    raise exception 'Not authorised to close this fleet day' using errcode = '42501';
  end if;
  if p_close_date is null or p_summary is null or jsonb_typeof(p_summary) <> 'object'
    or p_discrepancy_snapshot is null or jsonb_typeof(p_discrepancy_snapshot) <> 'array' then
    raise exception 'A valid date, summary object and discrepancy array are required';
  end if;
  if p_close_date > (now() at time zone 'Africa/Maputo')::date then
    raise exception 'A future calendar date cannot be closed';
  end if;
  if p_notes is not null and length(trim(p_notes)) > 2000 then
    raise exception 'Close notes cannot exceed 2000 characters';
  end if;

  select * into v_existing from public.fleet_daily_closures
    where organization_id = p_organization_id and close_date = p_close_date
    for update;
  if found and v_existing.status = 'closed' then
    raise exception 'This day is already closed; reopen it with a reason before replacing the snapshot';
  end if;

  if found then
    update public.fleet_daily_closures set
      status = 'closed', summary = p_summary,
      discrepancy_snapshot = p_discrepancy_snapshot,
      notes = nullif(trim(coalesce(p_notes,'')), ''),
      closed_by = v_actor, closed_at = now(),
      reopened_by = null, reopened_at = null, reopen_reason = null,
      updated_at = now()
    where id = v_existing.id returning * into v_result;
  else
    insert into public.fleet_daily_closures(
      organization_id,close_date,status,summary,discrepancy_snapshot,notes,closed_by
    ) values (
      p_organization_id,p_close_date,'closed',p_summary,p_discrepancy_snapshot,
      nullif(trim(coalesce(p_notes,'')),''),v_actor
    ) returning * into v_result;
  end if;

  insert into public.fleet_daily_closure_events(
    organization_id,closure_id,event_type,reason,actor_id
  ) values (p_organization_id,v_result.id,'closed',nullif(trim(coalesce(p_notes,'')),''),v_actor);
  return v_result;
end;
$$;
revoke all on function public.close_fleet_daily_closure(uuid,date,jsonb,jsonb,text) from public,anon;
grant execute on function public.close_fleet_daily_closure(uuid,date,jsonb,jsonb,text) to authenticated;

create or replace function public.reopen_fleet_daily_closure(
  p_organization_id uuid,
  p_closure_id uuid,
  p_reason text
)
returns public.fleet_daily_closures
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_result public.fleet_daily_closures;
begin
  if v_actor is null
    or not private.has_fleet_app_access(p_organization_id)
    or not private.has_org_role(p_organization_id,array['owner','admin','manager']::public.organization_role[]) then
    raise exception 'Not authorised to reopen this fleet day' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason,''))) < 3 or length(trim(p_reason)) > 1000 then
    raise exception 'A reopening reason between 3 and 1000 characters is required';
  end if;

  update public.fleet_daily_closures set
    status = 'reopened', reopened_by = v_actor, reopened_at = now(),
    reopen_reason = trim(p_reason), updated_at = now()
  where id = p_closure_id and organization_id = p_organization_id and status = 'closed'
  returning * into v_result;
  if not found then
    raise exception 'Closed day not found or already reopened';
  end if;
  insert into public.fleet_daily_closure_events(
    organization_id,closure_id,event_type,reason,actor_id
  ) values (p_organization_id,v_result.id,'reopened',trim(p_reason),v_actor);
  return v_result;
end;
$$;
revoke all on function public.reopen_fleet_daily_closure(uuid,uuid,text) from public,anon;
grant execute on function public.reopen_fleet_daily_closure(uuid,uuid,text) to authenticated;

comment on table public.fleet_daily_closures is
  'Immutable operational close snapshots per organization and Mozambique calendar date; reopened only through an audited manager RPC.';
comment on table public.fleet_daily_closure_events is
  'Append-only audit events for closing and reopening daily fleet snapshots.';
