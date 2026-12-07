-- Meuruca M1 foundation: identity, tenant isolation and financial primitives
-- Apply with Supabase migrations. No production credentials or payment calls are included.

create extension if not exists pgcrypto;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create type public.organization_role as enum ('owner', 'admin', 'finance', 'manager', 'driver', 'client');
create type public.ledger_scope as enum ('organization', 'platform');
create type public.journal_status as enum ('draft', 'posted');
create type public.payment_provider as enum ('mpesa', 'bank_transfer', 'cash', 'other');
create type public.payment_direction as enum ('collection', 'payout');
create type public.payment_status as enum ('created', 'pending', 'succeeded', 'failed', 'expired', 'reversed', 'indeterminate');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  preferred_language text not null default 'pt-MZ',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 160),
  legal_name text,
  owner_user_id uuid not null references auth.users(id),
  currency char(3) not null default 'MZN' check (currency = 'MZN'),
  timezone text not null default 'Africa/Maputo',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.organization_role not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index organization_memberships_user_idx
  on public.organization_memberships(user_id, organization_id) where is_active;

create or replace function private.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.is_active
  );
$$;

create or replace function private.has_org_role(
  p_organization_id uuid,
  p_roles public.organization_role[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.is_active
      and m.role = any(p_roles)
  );
$$;

revoke all on function private.is_org_member(uuid) from public, anon;
revoke all on function private.has_org_role(uuid, public.organization_role[]) from public, anon;
grant execute on function private.is_org_member(uuid) to authenticated;
grant execute on function private.has_org_role(uuid, public.organization_role[]) to authenticated;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, nullif(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_meuruca on auth.users;
create trigger on_auth_user_created_meuruca
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.create_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.organization_memberships (organization_id, user_id, role)
  values (new.id, new.owner_user_id, 'owner')
  on conflict (organization_id, user_id) do nothing;
  return new;
end;
$$;
revoke all on function public.create_owner_membership() from public, anon, authenticated;

create trigger organization_owner_membership
  after insert on public.organizations
  for each row execute function public.create_owner_membership();

-- Operational ledgers belong to an organization. Platform subscriptions use a
-- separate platform ledger and never share tenant balances.
create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  scope public.ledger_scope not null,
  organization_id uuid references public.organizations(id) on delete restrict,
  code text not null,
  name text not null,
  account_type text not null check (account_type in ('asset','liability','equity','income','expense')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((scope = 'organization' and organization_id is not null)
      or (scope = 'platform' and organization_id is null))
);

create unique index ledger_accounts_org_code_uq
  on public.ledger_accounts(organization_id, code) where scope = 'organization';
create unique index ledger_accounts_platform_code_uq
  on public.ledger_accounts(code) where scope = 'platform';

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  scope public.ledger_scope not null,
  organization_id uuid references public.organizations(id) on delete restrict,
  reference text not null,
  description text not null,
  status public.journal_status not null default 'draft',
  idempotency_key text not null,
  reverses_entry_id uuid unique references public.journal_entries(id),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  posted_at timestamptz,
  check ((scope = 'organization' and organization_id is not null)
      or (scope = 'platform' and organization_id is null)),
);
create unique index journal_entries_org_idempotency_uq
  on public.journal_entries(organization_id, idempotency_key) where scope = 'organization';
create unique index journal_entries_platform_idempotency_uq
  on public.journal_entries(idempotency_key) where scope = 'platform';

create table public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  journal_entry_id uuid not null references public.journal_entries(id) on delete restrict,
  ledger_account_id uuid not null references public.ledger_accounts(id) on delete restrict,
  description text,
  debit numeric(18,2) not null default 0 check (debit >= 0),
  credit numeric(18,2) not null default 0 check (credit >= 0),
  created_at timestamptz not null default now(),
  check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0))
);

create index journal_entries_org_created_idx
  on public.journal_entries(organization_id, created_at desc);
create index journal_lines_entry_idx on public.journal_lines(journal_entry_id);

create or replace function public.validate_journal_line_tenant()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_entry public.journal_entries%rowtype;
  v_account public.ledger_accounts%rowtype;
begin
  select * into v_entry from public.journal_entries where id = new.journal_entry_id;
  select * into v_account from public.ledger_accounts where id = new.ledger_account_id;
  if v_entry.id is null or v_account.id is null then
    raise exception 'Journal entry or ledger account not found';
  end if;
  if v_entry.status <> 'draft' then
    raise exception 'Lines can only be added to draft entries';
  end if;
  if v_entry.scope <> v_account.scope
     or v_entry.organization_id is distinct from v_account.organization_id then
    raise exception 'Ledger account does not belong to the journal entry scope';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_journal_line_tenant() from public, anon, authenticated;
create trigger journal_line_tenant_guard
  before insert or update on public.journal_lines
  for each row execute function public.validate_journal_line_tenant();

create or replace function public.guard_posted_journal_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_entry_id uuid;
  v_status public.journal_status;
begin
  v_entry_id := case when tg_table_name = 'journal_entries' then old.id
                     else coalesce(old.journal_entry_id, new.journal_entry_id) end;
  if tg_table_name = 'journal_entries' then
    v_status := old.status;
  else
    select status into v_status from public.journal_entries where id = v_entry_id;
  end if;
  if v_status = 'posted' then
    raise exception 'Posted journal entries are immutable; create a compensating entry';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_posted_journal_mutation() from public, anon, authenticated;

create trigger journal_entry_immutable
  before update or delete on public.journal_entries
  for each row execute function public.guard_posted_journal_mutation();
create trigger journal_line_immutable
  before update or delete on public.journal_lines
  for each row execute function public.guard_posted_journal_mutation();

create or replace function public.post_journal_entry(p_entry_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.journal_entries%rowtype;
  v_lines integer;
  v_debits numeric(18,2);
  v_credits numeric(18,2);
begin
  select * into v_entry
  from public.journal_entries
  where id = p_entry_id
  for update;

  if not found then raise exception 'Journal entry not found'; end if;
  if v_entry.status <> 'draft' then raise exception 'Only draft entries can be posted'; end if;
  if v_entry.scope = 'organization'
     and not private.has_org_role(v_entry.organization_id,
       array['owner','admin','finance']::public.organization_role[]) then
    raise exception 'Insufficient permission to post this entry';
  end if;
  if v_entry.scope = 'platform' and current_setting('request.jwt.claim.role', true) <> 'service_role' then
    raise exception 'Platform ledger is restricted to trusted server operations';
  end if;

  select count(*), coalesce(sum(debit),0), coalesce(sum(credit),0)
    into v_lines, v_debits, v_credits
  from public.journal_lines where journal_entry_id = p_entry_id;

  if v_lines < 2 then raise exception 'A journal entry needs at least two lines'; end if;
  if v_debits <= 0 or v_debits <> v_credits then
    raise exception 'Journal entry is not balanced';
  end if;

  update public.journal_entries
    set status = 'posted', posted_at = now()
    where id = p_entry_id;
end;
$$;

revoke all on function public.post_journal_entry(uuid) from public, anon;
grant execute on function public.post_journal_entry(uuid) to authenticated, service_role;

create table public.payment_beneficiaries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  display_name text not null,
  phone_e164 text,
  provider public.payment_provider not null default 'mpesa',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete restrict,
  provider public.payment_provider not null,
  direction public.payment_direction not null,
  status public.payment_status not null default 'created',
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'MZN' check (currency = 'MZN'),
  external_reference text,
  internal_reference text not null unique,
  idempotency_key text not null unique,
  beneficiary_id uuid references public.payment_beneficiaries(id),
  provider_transaction_id text,
  failure_code text,
  failure_message text,
  initiated_at timestamptz,
  confirmed_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index payment_transactions_org_created_idx
  on public.payment_transactions(organization_id, created_at desc);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  monthly_price numeric(18,2) not null check (monthly_price >= 0),
  max_vehicles integer not null check (max_vehicles > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations(id) on delete restrict,
  plan_id uuid not null references public.subscription_plans(id),
  status text not null default 'trial' check (status in ('trial','active','grace_period','suspended','cancelled')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_period_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id) on delete restrict,
  provider public.payment_provider not null,
  status public.payment_status not null default 'created',
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'MZN' check (currency = 'MZN'),
  internal_reference text not null unique,
  idempotency_key text not null unique,
  external_reference text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

-- RLS: tenant records are visible only to active members of that organization.
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;
alter table public.payment_beneficiaries enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.subscription_payments enable row level security;

create policy "profiles_select_self" on public.profiles
  for select to authenticated using (id = auth.uid());
create policy "profiles_update_self" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy "organizations_select_member" on public.organizations
  for select to authenticated using (private.is_org_member(id));
create policy "organizations_insert_owner" on public.organizations
  for insert to authenticated with check (owner_user_id = auth.uid());
create policy "organizations_update_admin" on public.organizations
  for update to authenticated using (private.has_org_role(id, array['owner','admin']::public.organization_role[]))
  with check (private.has_org_role(id, array['owner','admin']::public.organization_role[]));

create policy "memberships_select_org" on public.organization_memberships
  for select to authenticated using (private.is_org_member(organization_id));
create policy "memberships_insert_admin" on public.organization_memberships
  for insert to authenticated
  with check (
    private.has_org_role(organization_id, array['owner','admin']::public.organization_role[])
    and (role <> 'owner' or private.has_org_role(organization_id, array['owner']::public.organization_role[]))
  );
create policy "memberships_update_admin" on public.organization_memberships
  for update to authenticated
  using (private.has_org_role(organization_id, array['owner','admin']::public.organization_role[]))
  with check (
    private.has_org_role(organization_id, array['owner','admin']::public.organization_role[])
    and (role <> 'owner' or private.has_org_role(organization_id, array['owner']::public.organization_role[]))
  );
create policy "memberships_delete_admin" on public.organization_memberships
  for delete to authenticated
  using (private.has_org_role(organization_id, array['owner','admin']::public.organization_role[]));

create policy "ledger_accounts_select_org" on public.ledger_accounts
  for select to authenticated using (
    scope = 'organization' and private.is_org_member(organization_id)
  );
create policy "journal_entries_select_org" on public.journal_entries
  for select to authenticated using (
    scope = 'organization' and private.is_org_member(organization_id)
  );
create policy "journal_entries_insert_finance" on public.journal_entries
  for insert to authenticated with check (
    scope = 'organization' and private.has_org_role(organization_id, array['owner','admin','finance']::public.organization_role[])
  );
create policy "journal_lines_select_org" on public.journal_lines
  for select to authenticated using (
    exists (select 1 from public.journal_entries e
      where e.id = journal_entry_id and e.scope = 'organization'
      and private.is_org_member(e.organization_id))
  );
create policy "journal_lines_insert_draft_finance" on public.journal_lines
  for insert to authenticated with check (
    exists (select 1 from public.journal_entries e
      where e.id = journal_entry_id and e.status = 'draft'
      and e.scope = 'organization'
      and private.has_org_role(e.organization_id, array['owner','admin','finance']::public.organization_role[]))
  );

create policy "beneficiaries_select_org" on public.payment_beneficiaries
  for select to authenticated using (private.is_org_member(organization_id));
create policy "beneficiaries_insert_finance" on public.payment_beneficiaries
  for insert to authenticated with check (
    private.has_org_role(organization_id, array['owner','admin','finance']::public.organization_role[])
  );
create policy "beneficiaries_update_finance" on public.payment_beneficiaries
  for update to authenticated
  using (private.has_org_role(organization_id, array['owner','admin','finance']::public.organization_role[]))
  with check (private.has_org_role(organization_id, array['owner','admin','finance']::public.organization_role[]));
create policy "beneficiaries_delete_admin" on public.payment_beneficiaries
  for delete to authenticated
  using (private.has_org_role(organization_id, array['owner','admin']::public.organization_role[]));

create policy "payments_select_org" on public.payment_transactions
  for select to authenticated using (
    organization_id is not null and private.is_org_member(organization_id)
  );
create policy "payments_insert_finance" on public.payment_transactions
  for insert to authenticated with check (
    organization_id is not null and private.has_org_role(organization_id, array['owner','admin','finance']::public.organization_role[])
  );

create policy "plans_read_active" on public.subscription_plans
  for select to authenticated using (is_active);
create policy "subscriptions_read_org" on public.subscriptions
  for select to authenticated using (private.is_org_member(organization_id));
create policy "subscription_payments_read_org" on public.subscription_payments
  for select to authenticated using (
    exists (select 1 from public.subscriptions s
      where s.id = subscription_id and private.is_org_member(s.organization_id))
  );

-- The client cannot change provider outcomes or post ledger entries directly.
revoke insert, update, delete on public.journal_entries from authenticated;
grant insert on public.journal_entries to authenticated;
revoke update, delete on public.journal_entries, public.journal_lines from authenticated;
grant insert on public.journal_lines to authenticated;
revoke insert, update, delete on public.payment_transactions from authenticated;
grant select on public.payment_transactions to authenticated;
revoke insert, update, delete on public.subscription_payments from authenticated;
grant select on public.subscription_payments to authenticated;
revoke insert, update, delete on public.subscriptions from authenticated;
grant select on public.subscriptions to authenticated;
revoke insert, update, delete on public.ledger_accounts from authenticated;
grant select on public.ledger_accounts to authenticated;
revoke insert, update, delete on public.subscription_plans from authenticated;
grant select on public.subscription_plans to authenticated;
