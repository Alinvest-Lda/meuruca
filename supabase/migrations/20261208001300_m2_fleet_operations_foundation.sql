-- M2 operational foundation: vehicles, drivers, assignments, activities
-- and financial attribution. Tenant-scoped, no live payment calls.

create table public.fleet_vehicles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  registration_number text not null,
  make text,
  model text,
  manufacture_year integer check (manufacture_year between 1950 and 2100),
  vehicle_type text not null check (vehicle_type in ('car','motorcycle','van','truck','other')),
  ownership_type text not null default 'owned' check (ownership_type in ('owned','rented','leased')),
  status text not null default 'active' check (status in ('active','inactive','maintenance')),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, registration_number),
  check (length(trim(registration_number)) between 3 and 24)
);

create table public.fleet_drivers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  full_name text not null check (length(trim(full_name)) between 2 and 160),
  phone text,
  licence_number text,
  licence_expiry date,
  status text not null default 'active' check (status in ('active','inactive','suspended')),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id),
  check (user_id is null or user_id <> '00000000-0000-0000-0000-000000000000'::uuid)
);

create unique index fleet_drivers_org_licence_uq
  on public.fleet_drivers(organization_id, licence_number)
  where licence_number is not null and length(trim(licence_number)) > 0;

create or replace function public.validate_fleet_driver_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is not null and not exists (
    select 1 from public.organization_memberships m
    where m.organization_id = new.organization_id
      and m.user_id = new.user_id
      and m.role = 'driver'
      and m.is_active
  ) then
    raise exception 'A linked driver account must be an active driver member of this organization';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_fleet_driver_membership() from public, anon, authenticated;

create trigger fleet_driver_membership_guard
  before insert or update of organization_id, user_id on public.fleet_drivers
  for each row execute function public.validate_fleet_driver_membership();

create table public.fleet_vehicle_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  vehicle_id uuid not null references public.fleet_vehicles(id) on delete restrict,
  driver_id uuid not null references public.fleet_drivers(id) on delete restrict,
  assignment_type text not null default 'primary' check (assignment_type in ('primary','temporary')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'active' check (status in ('active','closed')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at),
  check ((status = 'active' and ended_at is null) or (status = 'closed' and ended_at is not null))
);

create unique index fleet_one_active_driver_per_vehicle
  on public.fleet_vehicle_assignments(vehicle_id) where status = 'active';
create unique index fleet_one_active_vehicle_per_driver
  on public.fleet_vehicle_assignments(driver_id) where status = 'active';
create index fleet_assignments_org_started_idx
  on public.fleet_vehicle_assignments(organization_id, started_at desc);

-- Assignment history is append-only: an active assignment may be closed once,
-- but its identity and original start time cannot be rewritten or reactivated.
create or replace function public.guard_fleet_assignment_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.vehicle_id is distinct from old.vehicle_id
     or new.driver_id is distinct from old.driver_id
     or new.assignment_type is distinct from old.assignment_type
     or new.started_at is distinct from old.started_at
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Assignment identity and start details are immutable';
  end if;

  if old.status <> 'active' or new.status <> 'closed' then
    raise exception 'An active assignment may be closed once; closed assignments are immutable';
  end if;

  if new.ended_at is null then
    new.ended_at := now();
  end if;
  if new.ended_at < old.started_at then
    raise exception 'Assignment end cannot precede its start';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_fleet_assignment_transition() from public,anon,authenticated;
create trigger fleet_assignment_transition_guard
  before update on public.fleet_vehicle_assignments
  for each row execute function public.guard_fleet_assignment_transition();

create table public.fleet_activities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  vehicle_id uuid not null references public.fleet_vehicles(id) on delete restrict,
  driver_id uuid references public.fleet_drivers(id) on delete restrict,
  activity_type text not null check (activity_type in ('trip','delivery','rental','private_hire','other')),
  status text not null default 'planned' check (status in ('planned','in_progress','completed','cancelled')),
  started_at timestamptz,
  completed_at timestamptz,
  origin_label text,
  destination_label text,
  odometer_start numeric(12,1) check (odometer_start is null or odometer_start >= 0),
  odometer_end numeric(12,1) check (odometer_end is null or odometer_end >= 0),
  external_reference text,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (completed_at is null or started_at is null or completed_at >= started_at),
  check (status <> 'in_progress' or started_at is not null),
  check (status <> 'completed' or (started_at is not null and completed_at is not null)),
  check (odometer_end is null or odometer_start is null or odometer_end >= odometer_start)
);

create index fleet_activities_vehicle_date_idx
  on public.fleet_activities(organization_id, vehicle_id, started_at desc);
create index fleet_activities_driver_date_idx
  on public.fleet_activities(organization_id, driver_id, started_at desc);

-- Activity workflow is one-way: planned -> in progress -> completed,
-- with cancellation available from either open state. Closed records remain immutable.
create or replace function public.guard_fleet_activity_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('completed','cancelled') then
    raise exception 'Completed or cancelled activities are immutable';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'planned' and new.status in ('in_progress','cancelled'))
      or (old.status = 'in_progress' and new.status in ('completed','cancelled'))
    ) then
      raise exception 'Invalid fleet activity status transition';
    end if;

    if new.status = 'in_progress' and new.started_at is null then
      new.started_at := now();
    end if;
    if new.status in ('completed','cancelled') and new.completed_at is null then
      new.completed_at := now();
    end if;
  end if;

  if new.status = 'in_progress' and new.started_at is null then
    raise exception 'An in-progress activity requires a start timestamp';
  end if;
  if new.status = 'completed' and (new.started_at is null or new.completed_at is null) then
    raise exception 'A completed activity requires start and completion timestamps';
  end if;
  if new.completed_at is not null and new.started_at is not null
     and new.completed_at < new.started_at then
    raise exception 'Activity completion cannot precede its start';
  end if;
  if new.odometer_end is not null and new.odometer_start is not null
     and new.odometer_end < new.odometer_start then
    raise exception 'Activity end odometer cannot precede its start odometer';
  end if;

  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_fleet_activity_transition() from public, anon, authenticated;
create trigger fleet_activity_transition_guard
  before update on public.fleet_activities
  for each row execute function public.guard_fleet_activity_transition();

create or replace function public.set_fleet_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.set_fleet_updated_at() from public, anon, authenticated;

create trigger fleet_vehicles_updated_at
  before update on public.fleet_vehicles
  for each row execute function public.set_fleet_updated_at();
create trigger fleet_drivers_updated_at
  before update on public.fleet_drivers
  for each row execute function public.set_fleet_updated_at();
create trigger fleet_activities_updated_at
  before update on public.fleet_activities
  for each row execute function public.set_fleet_updated_at();

create unique index fleet_vehicles_org_registration_normalized_uq
  on public.fleet_vehicles(organization_id, lower(trim(registration_number)));

-- One confirmed financial event is attributed to at most one vehicle/activity.
-- Payments must already be succeeded; their amount and purpose are rechecked.
create table public.fleet_financial_attributions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  record_type text not null check (record_type in ('income','expense')),
  purpose_code text not null check (purpose_code in (
    'trip_income','delivery_income','vehicle_rental_income','driver_payout',
    'fuel_expense','maintenance_expense','insurance_expense','licence_tax_expense',
    'toll_parking_expense','platform_fee','customer_refund','other_income','other_expense'
  )),
  source_type text not null check (source_type in ('payment','cash','bank_transfer','manual')),
  payment_transaction_id uuid unique references public.payment_transactions(id) on delete restrict,
  vehicle_id uuid references public.fleet_vehicles(id) on delete restrict,
  driver_id uuid references public.fleet_drivers(id) on delete restrict,
  activity_id uuid references public.fleet_activities(id) on delete restrict,
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'MZN' check (currency = 'MZN'),
  occurred_at timestamptz not null default now(),
  description text not null check (length(trim(description)) between 3 and 500),
  status text not null default 'confirmed' check (status in ('confirmed','voided')),
  voided_at timestamptz,
  voided_by uuid references auth.users(id),
  void_reason text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (
    (status = 'confirmed' and voided_at is null and voided_by is null and void_reason is null)
    or
    (status = 'voided' and voided_at is not null and voided_by is not null
      and void_reason is not null and length(trim(void_reason)) between 3 and 500)
  ),
  check ((source_type = 'payment' and payment_transaction_id is not null)
      or (source_type <> 'payment' and payment_transaction_id is null)),
  check (
    (purpose_code in ('trip_income','delivery_income','vehicle_rental_income','other_income')
      and record_type = 'income')
    or
    (purpose_code in ('driver_payout','fuel_expense','maintenance_expense',
      'insurance_expense','licence_tax_expense','toll_parking_expense',
      'platform_fee','customer_refund','other_expense')
      and record_type = 'expense')
  )
);

create index fleet_financial_org_date_idx
  on public.fleet_financial_attributions(organization_id, occurred_at desc);
create index fleet_financial_vehicle_date_idx
  on public.fleet_financial_attributions(organization_id, vehicle_id, occurred_at desc);

create or replace function public.validate_fleet_tenant_references()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_driver_org uuid;
  v_vehicle_org uuid;
  v_activity_org uuid;
  v_payment public.payment_transactions%rowtype;
  v_assignment_ok boolean;
begin
  if tg_table_name = 'fleet_vehicle_assignments' then
    select organization_id into v_vehicle_org from public.fleet_vehicles where id = new.vehicle_id;
    select organization_id into v_driver_org from public.fleet_drivers where id = new.driver_id;
    if v_vehicle_org is distinct from new.organization_id
       or v_driver_org is distinct from new.organization_id then
      raise exception 'Vehicle and driver must belong to the assignment organization';
    end if;
    if new.status = 'active' then
      if not exists (select 1 from public.fleet_vehicles v
        where v.id = new.vehicle_id and v.status = 'active')
         or not exists (select 1 from public.fleet_drivers d
        where d.id = new.driver_id and d.status = 'active') then
        raise exception 'Only active vehicles and drivers can be assigned';
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'fleet_activities' then
    select organization_id into v_vehicle_org from public.fleet_vehicles where id = new.vehicle_id;
    if v_vehicle_org is distinct from new.organization_id then
      raise exception 'Activity vehicle belongs to another organization';
    end if;
    if new.status in ('planned','in_progress') and not exists (
      select 1 from public.fleet_vehicles v
      where v.id = new.vehicle_id and v.status = 'active'
    ) then
      raise exception 'Only an active vehicle can have a planned or in-progress activity';
    end if;
    if new.driver_id is not null then
      select organization_id into v_driver_org from public.fleet_drivers where id = new.driver_id;
      if v_driver_org is distinct from new.organization_id then
        raise exception 'Activity driver belongs to another organization';
      end if;
      if new.status in ('planned','in_progress') and not exists (
        select 1 from public.fleet_drivers d
        where d.id = new.driver_id and d.status = 'active'
      ) then
        raise exception 'Only an active driver can have a planned or in-progress activity';
      end if;
      select exists (
        select 1 from public.fleet_vehicle_assignments a
        where a.organization_id = new.organization_id
          and a.vehicle_id = new.vehicle_id
          and a.driver_id = new.driver_id
          and a.started_at <= coalesce(new.started_at, now())
          and (a.ended_at is null or a.ended_at >= coalesce(new.started_at, now()))
          and (new.status not in ('planned','in_progress') or a.status = 'active')
      ) into v_assignment_ok;
      if not v_assignment_ok then
        raise exception 'Activity driver must have an active assignment to the vehicle';
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'fleet_financial_attributions' then
    if tg_op = 'INSERT' then
      if new.status <> 'confirmed'
         or new.voided_at is not null or new.voided_by is not null or new.void_reason is not null then
        raise exception 'New financial attributions must start confirmed and without void metadata';
      end if;
      if auth.uid() is not null and new.created_by is distinct from auth.uid() then
        raise exception 'Financial attribution creator must match the authenticated user';
      end if;
      if auth.uid() is null
         and current_setting('request.jwt.claim.role', true) is distinct from 'service_role' then
        raise exception 'A trusted backend actor is required to create this financial attribution';
      end if;
    end if;
    if new.vehicle_id is not null then
      select organization_id into v_vehicle_org from public.fleet_vehicles where id = new.vehicle_id;
      if v_vehicle_org is distinct from new.organization_id then
        raise exception 'Financial attribution vehicle belongs to another organization';
      end if;
    end if;
    if new.driver_id is not null then
      select organization_id into v_driver_org from public.fleet_drivers where id = new.driver_id;
      if v_driver_org is distinct from new.organization_id then
        raise exception 'Financial attribution driver belongs to another organization';
      end if;
    end if;
    if new.activity_id is not null then
      select organization_id, vehicle_id into v_activity_org, v_vehicle_org
      from public.fleet_activities where id = new.activity_id;
      if v_activity_org is distinct from new.organization_id
         or (new.vehicle_id is not null and v_vehicle_org is distinct from new.vehicle_id) then
        raise exception 'Financial attribution activity does not match its organization and vehicle';
      end if;
    end if;
    if new.payment_transaction_id is not null then
      select * into v_payment
      from public.payment_transactions
      where id = new.payment_transaction_id;
      if not found
         or v_payment.organization_id is distinct from new.organization_id
         or v_payment.status <> 'succeeded'
         or v_payment.amount <> new.amount
         or ((new.record_type = 'income') and v_payment.direction <> 'collection')
         or ((new.record_type = 'expense') and v_payment.direction <> 'payout') then
        raise exception 'Linked payment must be succeeded, tenant-matched, same amount and direction';
      end if;
      if not exists (
        select 1 from public.payment_ledger_postings p
        where p.payment_transaction_id = new.payment_transaction_id
          and p.purpose_code = new.purpose_code
          and p.organization_id = new.organization_id
      ) then
        raise exception 'Linked payment must have a matching confirmed ledger posting';
      end if;
    end if;
    return new;
  end if;

  return new;
end;
$$;

revoke all on function public.validate_fleet_tenant_references() from public, anon, authenticated;

create trigger fleet_assignment_tenant_guard
  before insert or update on public.fleet_vehicle_assignments
  for each row execute function public.validate_fleet_tenant_references();
create trigger fleet_activity_tenant_guard
  before insert or update on public.fleet_activities
  for each row execute function public.validate_fleet_tenant_references();
create trigger fleet_financial_tenant_guard
  before insert or update on public.fleet_financial_attributions
  for each row execute function public.validate_fleet_tenant_references();

create or replace function public.guard_fleet_financial_attribution_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Financial attribution records cannot be deleted; void the record with a reason';
  end if;

  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.record_type is distinct from old.record_type
     or new.purpose_code is distinct from old.purpose_code
     or new.source_type is distinct from old.source_type
     or new.payment_transaction_id is distinct from old.payment_transaction_id
     or new.vehicle_id is distinct from old.vehicle_id
     or new.driver_id is distinct from old.driver_id
     or new.activity_id is distinct from old.activity_id
     or new.amount is distinct from old.amount
     or new.currency is distinct from old.currency
     or new.occurred_at is distinct from old.occurred_at
     or new.description is distinct from old.description
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Financial attribution details are immutable; create a correcting record';
  end if;

  if old.status <> 'confirmed' or new.status <> 'voided'
     or new.voided_by is null
     or new.void_reason is null or length(trim(new.void_reason)) not between 3 and 500 then
    raise exception 'Only a confirmed attribution may be voided once with a reason';
  end if;
  if old.payment_transaction_id is not null then
    raise exception 'Payment-linked attribution must be voided through the payment reversal workflow';
  end if;
  if auth.uid() is not null and new.voided_by <> auth.uid() then
    raise exception 'Voiding actor must match the authenticated user';
  end if;
  if auth.uid() is null
     and current_setting('request.jwt.claim.role', true) is distinct from 'service_role' then
    raise exception 'A trusted backend actor is required to void this record';
  end if;
  new.voided_at := now();

  return new;
end;
$$;
revoke all on function public.guard_fleet_financial_attribution_mutation() from public, anon, authenticated;

create trigger fleet_financial_attribution_immutable
  before update or delete on public.fleet_financial_attributions
  for each row execute function public.guard_fleet_financial_attribution_mutation();

create or replace function private.can_access_fleet_vehicle(p_organization_id uuid, p_vehicle_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.has_org_role(p_organization_id,
      array['owner','admin','finance','manager']::public.organization_role[])
    or exists (
      select 1
      from public.fleet_vehicle_assignments a
      join public.fleet_drivers d on d.id = a.driver_id
      where a.organization_id = p_organization_id
        and a.vehicle_id = p_vehicle_id
        and a.status = 'active'
        and d.user_id = auth.uid()
        and d.status = 'active'
        and exists (
          select 1 from public.organization_memberships m
          where m.organization_id = p_organization_id
            and m.user_id = auth.uid()
            and m.role = 'driver'
            and m.is_active
        )
    );
$$;
revoke all on function private.can_access_fleet_vehicle(uuid,uuid) from public, anon;
grant execute on function private.can_access_fleet_vehicle(uuid,uuid) to authenticated;

-- Every direct client read/write of fleet data is subject to the server-side
-- subscription decision. Billing/support/essential access remains separate.
create or replace function private.has_fleet_app_access(p_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case
    when not private.is_org_member(p_organization_id) then false
    else coalesce(
      (public.check_subscription_access(p_organization_id, 'app')->>'allowed')::boolean,
      false
    )
  end;
$$;
revoke all on function private.has_fleet_app_access(uuid) from public, anon;
grant execute on function private.has_fleet_app_access(uuid) to authenticated;

alter table public.fleet_vehicles enable row level security;
alter table public.fleet_drivers enable row level security;
alter table public.fleet_vehicle_assignments enable row level security;
alter table public.fleet_activities enable row level security;
alter table public.fleet_financial_attributions enable row level security;

grant select, insert, update on public.fleet_vehicles to authenticated;
grant select, insert, update on public.fleet_drivers to authenticated;
grant select, insert, update on public.fleet_vehicle_assignments to authenticated;
grant select, insert, update on public.fleet_activities to authenticated;
grant select, insert, update on public.fleet_financial_attributions to authenticated;
grant all on public.fleet_vehicles, public.fleet_drivers, public.fleet_vehicle_assignments,
  public.fleet_activities, public.fleet_financial_attributions to service_role;

create policy fleet_vehicles_read on public.fleet_vehicles
  for select to authenticated
  using (private.has_fleet_app_access(organization_id) and private.can_access_fleet_vehicle(organization_id,id));
create policy fleet_vehicles_manage on public.fleet_vehicles
  for all to authenticated
  using (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create policy fleet_drivers_read on public.fleet_drivers
  for select to authenticated
  using (
    private.has_fleet_app_access(organization_id)
    and (
      private.has_org_role(organization_id,array['owner','admin','finance','manager']::public.organization_role[])
      or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = fleet_drivers.organization_id
        and m.user_id = auth.uid()
        and m.role = 'driver'
        and m.is_active
        and fleet_drivers.user_id = auth.uid()
      )
    )
  );
create policy fleet_drivers_manage on public.fleet_drivers
  for all to authenticated
  using (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create policy fleet_assignments_read on public.fleet_vehicle_assignments
  for select to authenticated
  using (
    private.has_fleet_app_access(organization_id)
    and (
      private.has_org_role(organization_id,array['owner','admin','finance','manager']::public.organization_role[])
      or exists (
      select 1 from public.fleet_drivers d
      join public.organization_memberships m on m.organization_id = d.organization_id
        and m.user_id = d.user_id and m.role = 'driver' and m.is_active
      where d.id = driver_id and d.organization_id = fleet_vehicle_assignments.organization_id
        and d.user_id = auth.uid() and d.status = 'active'
      )
    )
  );
create policy fleet_assignments_manage on public.fleet_vehicle_assignments
  for all to authenticated
  using (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create policy fleet_activities_read on public.fleet_activities
  for select to authenticated
  using (
    private.has_fleet_app_access(organization_id)
    and (
      private.has_org_role(organization_id,array['owner','admin','finance','manager']::public.organization_role[])
      or exists (
      select 1 from public.fleet_drivers d
      join public.organization_memberships m on m.organization_id = d.organization_id
        and m.user_id = d.user_id and m.role = 'driver' and m.is_active
      where d.id = driver_id and d.organization_id = fleet_activities.organization_id
        and d.user_id = auth.uid() and d.status = 'active'
      )
    )
  );
create policy fleet_activities_manage on public.fleet_activities
  for all to authenticated
  using (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[]));

create policy fleet_financial_read on public.fleet_financial_attributions
  for select to authenticated
  using (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','finance','manager']::public.organization_role[]));
create policy fleet_financial_manage on public.fleet_financial_attributions
  for all to authenticated
  using (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','finance']::public.organization_role[]))
  with check (private.has_fleet_app_access(organization_id) and private.has_org_role(organization_id,array['owner','admin','finance']::public.organization_role[]));

comment on table public.fleet_vehicles is 'Tenant-scoped fleet vehicle register.';
comment on table public.fleet_drivers is 'Tenant-scoped driver register; user_id optionally links a driver login.';
comment on table public.fleet_vehicle_assignments is 'Time-bounded driver-to-vehicle assignments; one active vehicle per driver and one active driver per vehicle.';
comment on table public.fleet_activities is 'Operational trips, deliveries, rentals and private-hire activities with odometer readings.';
comment on table public.fleet_financial_attributions is 'Vehicle/activity-level income and cost attribution; payment links require a succeeded payment and matching ledger posting.';
