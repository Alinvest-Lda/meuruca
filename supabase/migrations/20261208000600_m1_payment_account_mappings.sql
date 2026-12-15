-- M1 business-purpose account mapping for tenant payment posting.
-- Each organization explicitly configures debit/credit accounts for each
-- payment purpose. No account is inferred from the collection/payout direction.

create table if not exists public.payment_account_mappings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  purpose_code text not null check (purpose_code in (
    'trip_income','delivery_income','vehicle_rental_income','driver_payout',
    'fuel_expense','maintenance_expense','insurance_expense','licence_tax_expense',
    'toll_parking_expense','platform_fee','customer_refund','other_income','other_expense'
  )),
  direction public.payment_direction not null,
  debit_account_id uuid not null
    references public.ledger_accounts(id) on delete restrict,
  credit_account_id uuid not null
    references public.ledger_accounts(id) on delete restrict,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) default auth.uid(),
  updated_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, purpose_code),
  check (debit_account_id <> credit_account_id),
  check (
    (purpose_code in ('trip_income','delivery_income','vehicle_rental_income','other_income')
      and direction = 'collection')
    or
    (purpose_code in ('driver_payout','fuel_expense','maintenance_expense',
      'insurance_expense','licence_tax_expense','toll_parking_expense',
      'platform_fee','customer_refund','other_expense')
      and direction = 'payout')
  )
);

create index if not exists payment_account_mappings_org_active_idx
  on public.payment_account_mappings(organization_id, is_active);

alter table public.payment_account_mappings enable row level security;
revoke all on public.payment_account_mappings from public, anon;
grant select, insert, update, delete on public.payment_account_mappings to authenticated;
grant all on public.payment_account_mappings to service_role;

create policy "payment_account_mappings_read_finance"
  on public.payment_account_mappings
  for select to authenticated
  using (private.has_org_role(
    organization_id,
    array['owner','admin','finance']::public.organization_role[]
  ));

create policy "payment_account_mappings_insert_finance"
  on public.payment_account_mappings
  for insert to authenticated
  with check (private.has_org_role(
    organization_id,
    array['owner','admin','finance']::public.organization_role[]
  ));

create policy "payment_account_mappings_update_finance"
  on public.payment_account_mappings
  for update to authenticated
  using (private.has_org_role(
    organization_id,
    array['owner','admin','finance']::public.organization_role[]
  ))
  with check (private.has_org_role(
    organization_id,
    array['owner','admin','finance']::public.organization_role[]
  ));

create policy "payment_account_mappings_delete_finance"
  on public.payment_account_mappings
  for delete to authenticated
  using (private.has_org_role(
    organization_id,
    array['owner','admin','finance']::public.organization_role[]
  ));

create or replace function public.validate_payment_account_mapping()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_debit public.ledger_accounts%rowtype;
  v_credit public.ledger_accounts%rowtype;
begin
  select * into v_debit
  from public.ledger_accounts a
  where a.id = new.debit_account_id;

  select * into v_credit
  from public.ledger_accounts a
  where a.id = new.credit_account_id;

  if v_debit.id is null or v_credit.id is null
     or not v_debit.is_active or not v_credit.is_active
     or v_debit.scope <> 'organization'
     or v_credit.scope <> 'organization'
     or v_debit.organization_id <> new.organization_id
     or v_credit.organization_id <> new.organization_id
     or new.debit_account_id = new.credit_account_id then
    raise exception 'Payment mapping accounts must be distinct, active accounts of the same organization';
  end if;

  if new.purpose_code in ('trip_income','delivery_income','vehicle_rental_income','other_income') then
    if v_debit.account_type <> 'asset' or v_credit.account_type <> 'income' then
      raise exception 'Income mapping requires an asset debit account and income credit account';
    end if;
  elsif v_debit.account_type not in ('expense','liability')
     or v_credit.account_type <> 'asset' then
    raise exception 'Payout mapping requires an expense/liability debit account and asset credit account';
  end if;

  -- Never trust client-supplied audit identities on authenticated writes.
  -- Trusted backend calls may still supply an explicit actor when auth.uid()
  -- is absent from a service-role context.
  if auth.uid() is not null then
    new.created_by := case when tg_op = 'INSERT' then auth.uid() else old.created_by end;
    new.updated_by := auth.uid();
  end if;

  new.updated_at := now();
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id
       or new.created_by is distinct from old.created_by then
      raise exception 'Payment mapping organization and creator are immutable';
    end if;
    new.updated_by := coalesce(auth.uid(), old.updated_by);
  end if;
  return new;
end;
$$;
revoke all on function public.validate_payment_account_mapping() from public, anon, authenticated;

drop trigger if exists payment_account_mapping_guard on public.payment_account_mappings;
create trigger payment_account_mapping_guard
  before insert or update on public.payment_account_mappings
  for each row execute function public.validate_payment_account_mapping();

create or replace function public.post_confirmed_payment_by_purpose(
  p_payment_transaction_id uuid,
  p_purpose_code text,
  p_description text
)
returns table (
  journal_entry_id uuid,
  reused boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payment_transactions%rowtype;
  v_mapping public.payment_account_mappings%rowtype;
begin
  if not private.is_trusted_payment_writer() then
    raise exception 'Only trusted backend operations may post confirmed payments';
  end if;

  if p_payment_transaction_id is null
     or p_purpose_code is null
     or p_description is null
     or length(trim(p_description)) < 3
     or length(p_description) > 500 then
    raise exception 'Purpose-based payment posting arguments are invalid';
  end if;

  select * into v_payment
  from public.payment_transactions t
  where t.id = p_payment_transaction_id
  for update;

  if not found then
    raise exception 'Payment transaction not found';
  end if;

  select * into v_mapping
  from public.payment_account_mappings m
  where m.organization_id = v_payment.organization_id
    and m.purpose_code = p_purpose_code
    and m.direction = v_payment.direction
    and m.is_active
  for share;

  if not found then
    raise exception 'No active account mapping exists for this organization, purpose and payment direction';
  end if;

  return query
  select p.journal_entry_id, p.reused
  from public.post_confirmed_payment_to_ledger(
    p_payment_transaction_id,
    v_mapping.debit_account_id,
    v_mapping.credit_account_id,
    p_description,
    p_purpose_code
  ) p;
end;
$$;

revoke all on function public.post_confirmed_payment_by_purpose(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.post_confirmed_payment_by_purpose(uuid, text, text)
  to service_role;

comment on table public.payment_account_mappings is
'Per-organization approved double-entry account mapping by business purpose and payment direction. Configure only after the chart of accounts is reviewed.';
comment on function public.post_confirmed_payment_by_purpose(uuid, text, text) is
'Posts a succeeded payment using the active tenant mapping for its explicit business purpose and direction. Does not infer accounting treatment from collection or payout alone.';
