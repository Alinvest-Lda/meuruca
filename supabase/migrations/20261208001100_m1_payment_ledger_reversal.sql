-- M1: compensate posted payment journals when the provider confirms a reversal.
-- Posted journals remain immutable; reversal always creates a new balanced entry.

-- Trusted backend posting is permitted only for verified service_role requests.
-- Interactive users still need owner/admin/finance membership.
create or replace function private.post_journal_entry(p_entry_id uuid)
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
  v_trusted_backend boolean;
begin
  select * into v_entry
  from public.journal_entries
  where id = p_entry_id
  for update;

  if not found then raise exception 'Journal entry not found'; end if;
  if v_entry.status <> 'draft' then raise exception 'Only draft entries can be posted'; end if;

  v_trusted_backend := private.is_trusted_payment_writer();
  if v_entry.scope = 'organization'
     and not v_trusted_backend
     and not private.has_org_role(v_entry.organization_id,
       array['owner','admin','finance']::public.organization_role[]) then
    raise exception 'Insufficient permission to post this entry';
  end if;
  if v_entry.scope = 'platform' and not v_trusted_backend then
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

revoke all on function private.post_journal_entry(uuid) from public, anon, authenticated;
grant execute on function private.post_journal_entry(uuid) to service_role;

create table if not exists public.payment_ledger_reversals (
  id uuid primary key default gen_random_uuid(),
  payment_transaction_id uuid not null unique
    references public.payment_transactions(id) on delete restrict,
  organization_id uuid not null
    references public.organizations(id) on delete restrict,
  original_journal_entry_id uuid not null unique
    references public.journal_entries(id) on delete restrict,
  reversal_journal_entry_id uuid not null unique
    references public.journal_entries(id) on delete restrict,
  created_at timestamptz not null default now()
);

alter table public.payment_ledger_reversals enable row level security;
revoke all on public.payment_ledger_reversals from public, anon, authenticated;
grant all on public.payment_ledger_reversals to service_role;

create or replace function public.reject_payment_ledger_reversal_mutation()
returns trigger
language plpgsql
set search_path = ''
as $
begin
  raise exception 'Payment ledger reversal records are append-only';
end;
$;
revoke all on function public.reject_payment_ledger_reversal_mutation()
  from public, anon, authenticated, service_role;

drop trigger if exists payment_ledger_reversal_no_mutation on public.payment_ledger_reversals;
create trigger payment_ledger_reversal_no_mutation
  before update or delete on public.payment_ledger_reversals
  for each row execute function public.reject_payment_ledger_reversal_mutation();

create or replace function public.reverse_payment_ledger_posting(
  p_payment_transaction_id uuid,
  p_description text default null
)
returns table (
  reversal_journal_entry_id uuid,
  reused boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payment_transactions%rowtype;
  v_posting public.payment_ledger_postings%rowtype;
  v_original public.journal_entries%rowtype;
  v_existing_reversal uuid;
  v_reversal_id uuid;
  v_description text;
begin
  if not private.is_trusted_payment_writer() then
    raise exception 'Only trusted backend operations may reverse payment ledger postings';
  end if;

  if p_payment_transaction_id is null
     or (p_description is not null and
       (length(trim(p_description)) < 3 or length(p_description) > 500)) then
    raise exception 'Payment ledger reversal arguments are invalid';
  end if;

  select * into v_payment
  from public.payment_transactions t
  where t.id = p_payment_transaction_id
  for update;

  if not found then raise exception 'Payment transaction not found'; end if;
  if v_payment.status <> 'reversed' then
    raise exception 'Only provider-confirmed reversed payments may reverse a ledger posting';
  end if;
  if v_payment.organization_id is null then
    raise exception 'Platform payment reversals require a separate platform accounting flow';
  end if;

  select r.reversal_journal_entry_id into v_existing_reversal
  from public.payment_ledger_reversals r
  where r.payment_transaction_id = v_payment.id;
  if found then
    return query select v_existing_reversal, true;
    return;
  end if;

  select * into v_posting
  from public.payment_ledger_postings p
  where p.payment_transaction_id = v_payment.id
  for update;

  -- A provider may report a reversal before a ledger entry was ever posted.
  -- In that case there is no accounting entry to compensate.
  if not found then
    return;
  end if;

  select * into v_original
  from public.journal_entries e
  where e.id = v_posting.journal_entry_id
  for share;

  if not found or v_original.status <> 'posted'
     or v_original.scope <> 'organization'
     or v_original.organization_id <> v_payment.organization_id then
    raise exception 'Original posted journal entry is missing or inconsistent';
  end if;

  v_description := coalesce(
    nullif(trim(p_description), ''),
    'Estorno de pagamento revertido: ' || v_payment.internal_reference
  );

  insert into public.journal_entries (
    scope, organization_id, reference, description,
    status, idempotency_key, reverses_entry_id, created_by
  ) values (
    'organization', v_payment.organization_id,
    v_payment.internal_reference, v_description,
    'draft', 'payment-reversal:' || v_payment.id::text,
    v_original.id, v_payment.created_by
  )
  returning id into v_reversal_id;

  insert into public.journal_lines (
    journal_entry_id, ledger_account_id, description, debit, credit
  )
  select
    v_reversal_id,
    l.ledger_account_id,
    v_description,
    l.credit,
    l.debit
  from public.journal_lines l
  where l.journal_entry_id = v_original.id;

  perform private.post_journal_entry(v_reversal_id);

  insert into public.payment_ledger_reversals (
    payment_transaction_id, organization_id,
    original_journal_entry_id, reversal_journal_entry_id
  ) values (
    v_payment.id, v_payment.organization_id,
    v_original.id, v_reversal_id
  );

  return query select v_reversal_id, false;
end;
$$;

revoke all on function public.reverse_payment_ledger_posting(uuid, text)
  from public, anon, authenticated;
grant execute on function public.reverse_payment_ledger_posting(uuid, text)
  to service_role;

create or replace function public.auto_reverse_payment_ledger_after_provider_reversal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'reversed' and old.status is distinct from new.status then
    if not private.is_trusted_payment_writer() then
      raise exception 'Only trusted provider events may trigger payment ledger reversal';
    end if;

    perform public.reverse_payment_ledger_posting(
      new.id,
      'Estorno automático após confirmação do provedor: ' || new.internal_reference
    );
  end if;
  return new;
end;
$$;

revoke all on function public.auto_reverse_payment_ledger_after_provider_reversal()
  from public, anon, authenticated, service_role;

drop trigger if exists payment_ledger_auto_reversal on public.payment_transactions;
create trigger payment_ledger_auto_reversal
  after update of status on public.payment_transactions
  for each row
  when (new.status = 'reversed' and old.status is distinct from new.status)
  execute function public.auto_reverse_payment_ledger_after_provider_reversal();

comment on table public.payment_ledger_reversals is
'Immutable links between provider-reversed payments, their original posted journal entries and the compensating reversal entries.';
comment on function public.reverse_payment_ledger_posting(uuid, text) is
'Creates one balanced compensating journal entry by swapping original debit/credit lines. Only provider-confirmed reversed payments may be reversed; the original posted journal is never modified.';
