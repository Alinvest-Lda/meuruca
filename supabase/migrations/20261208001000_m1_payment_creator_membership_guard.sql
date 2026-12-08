-- M1 security: tenant payment requests must be attributable to an active member.
-- This guard applies even to service_role inserts, which bypass ordinary RLS.

create or replace function public.guard_tenant_payment_creator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.organization_id is not null then
    if new.created_by is null or not exists (
      select 1
      from public.organization_memberships m
      where m.organization_id = new.organization_id
        and m.user_id = new.created_by
        and m.is_active
    ) then
      raise exception 'Tenant payment must be created by an active organization member';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_tenant_payment_creator() from public, anon, authenticated, service_role;

drop trigger if exists tenant_payment_creator_guard on public.payment_transactions;
create trigger tenant_payment_creator_guard
  before insert or update of organization_id, created_by
  on public.payment_transactions
  for each row execute function public.guard_tenant_payment_creator();

comment on function public.guard_tenant_payment_creator() is
'Enforces creator attribution for tenant payment transactions even when trusted service_role bypasses RLS. Platform-level transactions without an organization remain outside this tenant rule.';
