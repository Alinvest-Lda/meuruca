-- Meuruca M1 hardening: membership invariants, payment tenant integrity and grants.
-- Ordered after the four M1 migrations already recorded in the Supabase project.
-- Apply only after review and run the M1 security tests in a disposable environment.

create or replace function private.is_service_role()
returns boolean
language sql
stable
set search_path = ''
as $$
  select
    coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or current_user in ('postgres', 'supabase_admin', 'service_role');
$$;
revoke all on function private.is_service_role() from public, anon;
grant execute on function private.is_service_role() to authenticated, service_role;

-- The owner identity is established at organization creation and cannot be reassigned
-- through ordinary client updates.
create or replace function public.guard_organization_owner_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_user_id is distinct from old.owner_user_id
     and not private.is_service_role() then
    raise exception 'Organization owner identity is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_organization_owner_identity() from public, anon, authenticated;
drop trigger if exists organization_owner_identity_guard on public.organizations;
create trigger organization_owner_identity_guard
  before update on public.organizations
  for each row execute function public.guard_organization_owner_identity();

-- Owners are provisioned only by the organization-creation trigger or trusted server
-- operations. Tenant admins cannot create, promote, deactivate or delete owner rows.
create or replace function public.guard_membership_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_service_role() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.role = 'owner' then
      raise exception 'Owner membership can only be provisioned by trusted operations';
    end if;
    if new.user_id = auth.uid() then
      raise exception 'Users cannot create their own organization membership';
    end if;
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id
     or new.user_id is distinct from old.user_id then
    raise exception 'Membership identity is immutable';
  end if;

  if old.role = 'owner' or new.role = 'owner' then
    raise exception 'Owner membership is managed only by trusted operations';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_membership_invariants() from public, anon, authenticated;
drop trigger if exists membership_invariants_guard on public.organization_memberships;
create trigger membership_invariants_guard
  before insert or update or delete on public.organization_memberships
  for each row execute function public.guard_membership_invariants();

drop policy if exists memberships_insert_admin on public.organization_memberships;
drop policy if exists memberships_update_admin on public.organization_memberships;
drop policy if exists memberships_delete_admin on public.organization_memberships;

create policy memberships_insert_admin on public.organization_memberships
  for insert to authenticated
  with check (
    role <> 'owner'
    and user_id <> (select auth.uid())
    and private.has_org_role(organization_id, array['owner','admin']::public.organization_role[])
  );
create policy memberships_update_admin on public.organization_memberships
  for update to authenticated
  using (
    role <> 'owner'
    and private.has_org_role(organization_id, array['owner','admin']::public.organization_role[])
  )
  with check (
    role <> 'owner'
    and private.has_org_role(organization_id, array['owner','admin']::public.organization_role[])
  );
create policy memberships_delete_admin on public.organization_memberships
  for delete to authenticated
  using (
    role <> 'owner'
    and private.has_org_role(organization_id, array['owner','admin']::public.organization_role[])
  );

-- A payment may only reference a beneficiary belonging to the same tenant.
-- Platform-level payment rows must not reference tenant beneficiaries.
create or replace function public.validate_payment_beneficiary_tenant()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_beneficiary_org uuid;
begin
  if new.beneficiary_id is null then
    return new;
  end if;

  select organization_id into v_beneficiary_org
  from public.payment_beneficiaries
  where id = new.beneficiary_id;

  if not found then
    raise exception 'Payment beneficiary not found';
  end if;

  if new.organization_id is null
     or v_beneficiary_org is distinct from new.organization_id then
    raise exception 'Payment beneficiary belongs to a different organization';
  end if;

  return new;
end;
$$;
revoke all on function public.validate_payment_beneficiary_tenant() from public, anon, authenticated;
drop trigger if exists payment_beneficiary_tenant_guard on public.payment_transactions;
create trigger payment_beneficiary_tenant_guard
  before insert or update of organization_id, beneficiary_id
  on public.payment_transactions
  for each row execute function public.validate_payment_beneficiary_tenant();

-- Explicit table grants: RLS policies alone do not replace SQL privileges.
revoke all on public.profiles,
  public.organizations,
  public.organization_memberships,
  public.ledger_accounts,
  public.journal_entries,
  public.journal_lines,
  public.payment_beneficiaries,
  public.payment_transactions,
  public.subscription_plans,
  public.subscriptions,
  public.subscription_payments
from anon;

revoke all on public.profiles,
  public.organizations,
  public.organization_memberships,
  public.ledger_accounts,
  public.journal_entries,
  public.journal_lines,
  public.payment_beneficiaries,
  public.payment_transactions,
  public.subscription_plans,
  public.subscriptions,
  public.subscription_payments
from authenticated;

grant select, update on public.profiles to authenticated;
grant select, insert, update on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_memberships to authenticated;
grant select on public.ledger_accounts to authenticated;
grant select, insert on public.journal_entries to authenticated;
grant select, insert on public.journal_lines to authenticated;
grant select, insert, update, delete on public.payment_beneficiaries to authenticated;
grant select on public.payment_transactions to authenticated;
grant select on public.subscription_plans to authenticated;
grant select on public.subscriptions to authenticated;
grant select on public.subscription_payments to authenticated;

-- Client-side mutation of provider outcomes, subscription state, and ledger posting
-- remains prohibited. Trusted server operations use service_role.
