-- M1 payment lifecycle hardening.
-- Provider outcomes are written by trusted backend operations only.
-- This migration does not call M-Pesa or move funds.

create unique index if not exists payment_provider_transaction_uq
  on public.payment_transactions(provider, provider_transaction_id)
  where provider_transaction_id is not null;

create or replace function private.is_trusted_payment_writer()
returns boolean
language sql
stable
set search_path = ''
as $$
  select
    coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or current_user in ('postgres', 'supabase_admin', 'service_role');
$$;
revoke all on function private.is_trusted_payment_writer() from public, anon, authenticated;
grant execute on function private.is_trusted_payment_writer() to service_role;

create or replace function public.guard_payment_transaction_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_transition_allowed boolean := false;
begin
  if tg_op = 'INSERT' then
    -- Authenticated clients have no INSERT privilege/RLS policy. Keep this guard
    -- as defence in depth in case a future grant is introduced accidentally.
    if not private.is_trusted_payment_writer() then
      raise exception 'Payment transactions must be created by trusted backend operations';
    end if;
    if new.status not in ('created','pending') then
      raise exception 'A new payment must start in created or pending state';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'DELETE' then
    if not private.is_trusted_payment_writer() then
      raise exception 'Payment transaction deletion is prohibited';
    end if;
    raise exception 'Payment transactions are retained for audit; use reversal or correction';
  end if;

  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.provider is distinct from old.provider
     or new.direction is distinct from old.direction
     or new.amount is distinct from old.amount
     or new.currency is distinct from old.currency
     or new.internal_reference is distinct from old.internal_reference
     or new.idempotency_key is distinct from old.idempotency_key
     or new.beneficiary_id is distinct from old.beneficiary_id
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Payment identity and request fields are immutable';
  end if;

  if new.status is distinct from old.status then
    if not private.is_trusted_payment_writer() then
      raise exception 'Only trusted backend operations may change payment status';
    end if;

    v_transition_allowed :=
      (old.status = 'created' and new.status in ('pending','failed','expired','indeterminate'))
      or (old.status = 'pending' and new.status in ('succeeded','failed','expired','indeterminate'))
      or (old.status = 'indeterminate' and new.status in ('pending','succeeded','failed','reversed'))
      or (old.status = 'succeeded' and new.status = 'reversed');

    if not v_transition_allowed then
      raise exception 'Invalid payment status transition: % -> %', old.status, new.status;
    end if;
  end if;

  if (new.provider_transaction_id is distinct from old.provider_transaction_id
      or new.external_reference is distinct from old.external_reference
      or new.failure_code is distinct from old.failure_code
      or new.failure_message is distinct from old.failure_message
      or new.initiated_at is distinct from old.initiated_at
      or new.confirmed_at is distinct from old.confirmed_at)
     and not private.is_trusted_payment_writer() then
    raise exception 'Provider result fields may only be changed by trusted backend operations';
  end if;

  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_payment_transaction_lifecycle() from public, anon, authenticated;

drop trigger if exists payment_transaction_lifecycle_guard on public.payment_transactions;
create trigger payment_transaction_lifecycle_guard
  before insert or update or delete on public.payment_transactions
  for each row execute function public.guard_payment_transaction_lifecycle();

-- Provider transaction identifiers must be unique per provider (enforced above).
-- Do not grant client write access to provider outcomes.
revoke insert, update, delete on public.payment_transactions from anon, authenticated;
grant select on public.payment_transactions to authenticated;
grant all on public.payment_transactions to service_role;
