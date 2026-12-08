-- M1: controlled, idempotent posting of confirmed payments to the tenant ledger.
-- The backend must supply the debit/credit accounts based on the business purpose.
-- No generic assumption that every collection is revenue or every payout is expense.

create table if not exists public.payment_ledger_postings (
  id uuid primary key default gen_random_uuid(),
  payment_transaction_id uuid not null unique
    references public.payment_transactions(id) on delete restrict,
  journal_entry_id uuid not null unique
    references public.journal_entries(id) on delete restrict,
  organization_id uuid not null
    references public.organizations(id) on delete restrict,
  purpose_code text not null check (purpose_code in (
    'trip_income','delivery_income','vehicle_rental_income','driver_payout',
    'fuel_expense','maintenance_expense','insurance_expense','licence_tax_expense',
    'toll_parking_expense','platform_fee','customer_refund','other_income','other_expense'
  )),
  created_at timestamptz not null default now()
);

create index if not exists payment_ledger_postings_org_created_idx
  on public.payment_ledger_postings(organization_id, created_at desc);

alter table public.payment_ledger_postings enable row level security;
revoke all on public.payment_ledger_postings from public, anon, authenticated;
grant all on public.payment_ledger_postings to service_role;

create or replace function public.post_confirmed_payment_to_ledger(
  p_payment_transaction_id uuid,
  p_debit_account_id uuid,
  p_credit_account_id uuid,
  p_description text,
  p_purpose_code text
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
  v_debit public.ledger_accounts%rowtype;
  v_credit public.ledger_accounts%rowtype;
  v_existing_entry uuid;
  v_existing_purpose text;
  v_entry_id uuid;
begin
  if not private.is_trusted_payment_writer() then
    raise exception 'Only trusted backend operations may post confirmed payments';
  end if;

  if p_payment_transaction_id is null
     or p_debit_account_id is null
     or p_credit_account_id is null
     or p_debit_account_id = p_credit_account_id
     or p_description is null
     or length(trim(p_description)) < 3
     or length(p_description) > 500
     or p_purpose_code is null
     or p_purpose_code not in (
       'trip_income','delivery_income','vehicle_rental_income','driver_payout',
       'fuel_expense','maintenance_expense','insurance_expense','licence_tax_expense',
       'toll_parking_expense','platform_fee','customer_refund','other_income','other_expense'
     ) then
    raise exception 'Payment ledger posting arguments are invalid';
  end if;

  select * into v_payment
  from public.payment_transactions t
  where t.id = p_payment_transaction_id
  for update;

  if not found then
    raise exception 'Payment transaction not found';
  end if;
  if v_payment.organization_id is null then
    raise exception 'Platform payments require a separate platform accounting flow';
  end if;
  if v_payment.status <> 'succeeded' then
    raise exception 'Only confirmed successful payments may be posted to the ledger';
  end if;

  select p.journal_entry_id, p.purpose_code
    into v_existing_entry, v_existing_purpose
  from public.payment_ledger_postings p
  where p.payment_transaction_id = v_payment.id;

  if found then
    if v_existing_purpose is distinct from p_purpose_code then
      raise exception 'Payment was already posted with a different business purpose';
    end if;
    return query select v_existing_entry, true;
    return;
  end if;

  select * into v_debit
  from public.ledger_accounts a
  where a.id = p_debit_account_id
  for share;

  select * into v_credit
  from public.ledger_accounts a
  where a.id = p_credit_account_id
  for share;

  if v_debit.id is null or v_credit.id is null
     or not v_debit.is_active or not v_credit.is_active
     or v_debit.scope <> 'organization'
     or v_credit.scope <> 'organization'
     or v_debit.organization_id <> v_payment.organization_id
     or v_credit.organization_id <> v_payment.organization_id then
    raise exception 'Both ledger accounts must be active accounts of the payment organization';
  end if;

  insert into public.journal_entries (
    scope, organization_id, reference, description,
    status, idempotency_key, created_by
  ) values (
    'organization', v_payment.organization_id,
    v_payment.internal_reference, p_description,
    'draft', 'payment:' || v_payment.id::text, v_payment.created_by
  )
  returning id into v_entry_id;

  insert into public.journal_lines (
    journal_entry_id, ledger_account_id, description, debit, credit
  ) values
    (v_entry_id, v_debit.id, p_description, v_payment.amount, 0),
    (v_entry_id, v_credit.id, p_description, 0, v_payment.amount);

  perform private.post_journal_entry(v_entry_id);

  insert into public.payment_ledger_postings (
    payment_transaction_id, journal_entry_id, organization_id, purpose_code
  ) values (
    v_payment.id, v_entry_id, v_payment.organization_id, p_purpose_code
  );

  return query select v_entry_id, false;
end;
$$;

revoke all on function public.post_confirmed_payment_to_ledger(uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
-- Internal helper: only the owner-executed purpose-mapping RPC may call this.
-- Do not expose arbitrary account selection through PostgREST/service_role.
revoke all on function public.post_confirmed_payment_to_ledger(uuid, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;

comment on function public.post_confirmed_payment_to_ledger(uuid, uuid, uuid, text, text)
  is 'Posts a confirmed tenant payment exactly once with a required purpose code. Trusted backend supplies debit/credit accounts from an approved mapping; never assumes collections are revenue or payouts are expenses.';
