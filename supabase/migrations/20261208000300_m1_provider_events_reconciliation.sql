-- M1: idempotent provider events and reconciliation queue.
-- This records authenticated results; it does not call or query Vodacom.

create table if not exists public.payment_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider public.payment_provider not null,
  provider_event_id text not null,
  payment_transaction_id uuid not null
    references public.payment_transactions(id) on delete restrict,
  event_fingerprint text not null,
  applied_status public.payment_status not null,
  received_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);

create index if not exists payment_provider_events_transaction_idx
  on public.payment_provider_events(payment_transaction_id, received_at desc);

alter table public.payment_provider_events enable row level security;
revoke all on public.payment_provider_events from public, anon, authenticated;
grant select on public.payment_provider_events to service_role;
grant insert on public.payment_provider_events to service_role;

create or replace function public.reject_provider_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Provider event records are append-only';
end;
$$;
revoke all on function public.reject_provider_event_mutation() from public, anon, authenticated;

drop trigger if exists payment_provider_event_no_mutation on public.payment_provider_events;
create trigger payment_provider_event_no_mutation
  before update or delete on public.payment_provider_events
  for each row execute function public.reject_provider_event_mutation();

create or replace function public.apply_payment_provider_event(
  p_provider public.payment_provider,
  p_provider_event_id text,
  p_internal_reference text,
  p_provider_transaction_id text,
  p_status public.payment_status,
  p_amount numeric,
  p_external_reference text default null,
  p_failure_code text default null
)
returns table (
  payment_transaction_id uuid,
  payment_status public.payment_status,
  reused boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payment_transactions%rowtype;
  v_fingerprint text;
  v_existing_fingerprint text;
  v_existing_payment_id uuid;
begin
  if not private.is_trusted_payment_writer() then
    raise exception 'Only trusted backend operations may apply provider events';
  end if;

  if p_provider is null
     or p_status is null
     or p_provider_event_id is null or length(trim(p_provider_event_id)) = 0 or length(p_provider_event_id) > 256
     or p_internal_reference is null or length(trim(p_internal_reference)) = 0 or length(p_internal_reference) > 160
     or p_status not in ('pending','succeeded','failed','expired','reversed')
     or p_amount is null or p_amount <= 0
     or (p_provider_transaction_id is not null and (length(trim(p_provider_transaction_id)) = 0 or length(p_provider_transaction_id) > 256))
     or (p_external_reference is not null and length(p_external_reference) > 256)
     or (p_failure_code is not null and length(p_failure_code) > 128) then
    raise exception 'Invalid provider event';
  end if;

  if p_status in ('succeeded','reversed') and
     (p_provider_transaction_id is null or length(trim(p_provider_transaction_id)) = 0) then
    raise exception 'A provider transaction reference is required for a confirmed result';
  end if;

  select * into v_payment
  from public.payment_transactions t
  where t.provider = p_provider
    and t.internal_reference = p_internal_reference
  for update;

  if not found then
    raise exception 'No payment matches the provider and internal reference';
  end if;

  if v_payment.amount <> p_amount then
    raise exception 'Provider event amount does not match the payment request';
  end if;

  v_fingerprint := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'provider', p_provider,
          'provider_event_id', p_provider_event_id,
          'internal_reference', p_internal_reference,
          'provider_transaction_id', p_provider_transaction_id,
          'status', p_status,
          'amount', p_amount,
          'external_reference', p_external_reference,
          'failure_code', p_failure_code
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  select e.event_fingerprint, e.payment_transaction_id
    into v_existing_fingerprint, v_existing_payment_id
  from public.payment_provider_events e
  where e.provider = p_provider
    and e.provider_event_id = p_provider_event_id;

  if found then
    if v_existing_fingerprint is distinct from v_fingerprint
       or v_existing_payment_id is distinct from v_payment.id then
      raise exception 'Provider event identifier was replayed with different content';
    end if;
    return query select v_payment.id, v_payment.status, true;
    return;
  end if;

  -- A provider event cannot silently change the transaction identity.
  if v_payment.provider_transaction_id is not null
     and p_provider_transaction_id is not null
     and v_payment.provider_transaction_id <> p_provider_transaction_id then
    raise exception 'Provider transaction reference mismatch';
  end if;

  if v_payment.external_reference is not null
     and p_external_reference is not null
     and v_payment.external_reference <> p_external_reference then
    raise exception 'Provider external reference mismatch';
  end if;

  update public.payment_transactions
  set status = p_status,
      provider_transaction_id = coalesce(provider_transaction_id, p_provider_transaction_id),
      external_reference = coalesce(p_external_reference, external_reference),
      failure_code = p_failure_code,
      confirmed_at = case when p_status in ('succeeded','reversed') then now() else confirmed_at end
  where id = v_payment.id;

  insert into public.payment_provider_events (
    provider, provider_event_id, payment_transaction_id,
    event_fingerprint, applied_status
  ) values (
    p_provider, p_provider_event_id, v_payment.id,
    v_fingerprint, p_status
  );

  return query
  select t.id, t.status, false
  from public.payment_transactions t
  where t.id = v_payment.id;
end;
$$;

revoke all on function public.apply_payment_provider_event(
  public.payment_provider, text, text, text, public.payment_status, numeric, text, text
) from public, anon, authenticated;
grant execute on function public.apply_payment_provider_event(
  public.payment_provider, text, text, text, public.payment_status, numeric, text, text
) to service_role;

create or replace function public.list_payment_reconciliation_candidates(
  p_min_age_seconds integer default 300,
  p_limit integer default 100
)
returns table (
  payment_transaction_id uuid,
  organization_id uuid,
  provider public.payment_provider,
  direction public.payment_direction,
  status public.payment_status,
  amount numeric,
  internal_reference text,
  msisdn text,
  provider_transaction_id text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_trusted_payment_writer() then
    raise exception 'Only trusted backend operations may list reconciliation candidates';
  end if;
  if p_min_age_seconds is null or p_limit is null
     or p_min_age_seconds < 60 or p_min_age_seconds > 86400
     or p_limit < 1 or p_limit > 500 then
    raise exception 'Reconciliation query bounds are invalid';
  end if;

  return query
  select t.id, t.organization_id, t.provider, t.direction, t.status,
         t.amount, t.internal_reference, t.msisdn,
         t.provider_transaction_id, t.updated_at
  from public.payment_transactions t
  where t.status in ('pending','indeterminate')
    and t.provider = 'mpesa'
    and t.updated_at <= now() - make_interval(secs => p_min_age_seconds)
  order by t.updated_at asc
  limit p_limit;
end;
$$;

revoke all on function public.list_payment_reconciliation_candidates(integer, integer)
  from public, anon, authenticated;
grant execute on function public.list_payment_reconciliation_candidates(integer, integer)
  to service_role;

comment on function public.apply_payment_provider_event(
  public.payment_provider, text, text, text, public.payment_status, numeric, text, text
) is 'Applies an already-authenticated provider event idempotently; does not authenticate Vodacom or initiate payments.';

comment on function public.list_payment_reconciliation_candidates(integer, integer)
  is 'Returns stale pending/indeterminate M-Pesa transactions for a trusted backend query worker; never resubmits a payment.';
