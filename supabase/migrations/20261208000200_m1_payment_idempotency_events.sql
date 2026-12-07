-- M1 payment idempotency, request fingerprint and append-only audit trail.
-- This migration persists requests only; it does not call Vodacom or move funds.

-- Trigger execution uses the caller's privileges. Give the trusted backend
-- role access to the private helper schema used by the lifecycle guard.
grant usage on schema private to service_role;
grant execute on function private.is_trusted_payment_writer() to service_role;

alter table public.payment_transactions
  add column if not exists request_fingerprint text,
  add column if not exists msisdn text;

create table if not exists public.payment_transaction_events (
  id uuid primary key default gen_random_uuid(),
  payment_transaction_id uuid not null
    references public.payment_transactions(id) on delete restrict,
  organization_id uuid references public.organizations(id) on delete restrict,
  event_type text not null check (event_type in ('created','status_changed','provider_result_updated')),
  from_status public.payment_status,
  to_status public.payment_status not null,
  provider_transaction_id text,
  failure_code text,
  occurred_at timestamptz not null default now()
);

create index if not exists payment_events_transaction_time_idx
  on public.payment_transaction_events(payment_transaction_id, occurred_at);

create index if not exists payment_events_org_time_idx
  on public.payment_transaction_events(organization_id, occurred_at desc);

alter table public.payment_transaction_events enable row level security;

create policy "payment_events_select_org" on public.payment_transaction_events
  for select to authenticated
  using (
    organization_id is not null
    and private.is_org_member(organization_id)
  );

revoke all on public.payment_transaction_events from public, anon, authenticated;
grant select on public.payment_transaction_events to authenticated;
grant insert on public.payment_transaction_events to service_role;
grant usage on schema private to service_role;

create or replace function public.reject_payment_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Payment audit events are append-only';
end;
$$;
revoke all on function public.reject_payment_event_mutation() from public, anon, authenticated;

drop trigger if exists payment_event_no_mutation on public.payment_transaction_events;
create trigger payment_event_no_mutation
  before update or delete on public.payment_transaction_events
  for each row execute function public.reject_payment_event_mutation();

create or replace function public.capture_payment_transaction_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
begin
  if tg_op = 'INSERT' then
    v_event_type := 'created';
    insert into public.payment_transaction_events (
      payment_transaction_id, organization_id, event_type,
      from_status, to_status, provider_transaction_id, failure_code
    ) values (
      new.id, new.organization_id, v_event_type,
      null, new.status, new.provider_transaction_id, new.failure_code
    );
    return new;
  end if;

  if new.status is distinct from old.status then
    v_event_type := 'status_changed';
  elsif new.provider_transaction_id is distinct from old.provider_transaction_id
     or new.failure_code is distinct from old.failure_code
     or new.failure_message is distinct from old.failure_message
     or new.external_reference is distinct from old.external_reference then
    v_event_type := 'provider_result_updated';
  else
    return new;
  end if;

  insert into public.payment_transaction_events (
    payment_transaction_id, organization_id, event_type,
    from_status, to_status, provider_transaction_id, failure_code
  ) values (
    new.id, new.organization_id, v_event_type,
    old.status, new.status, new.provider_transaction_id, new.failure_code
  );
  return new;
end;
$$;
revoke all on function public.capture_payment_transaction_event() from public, anon, authenticated;

drop trigger if exists payment_transaction_audit_event on public.payment_transactions;
create trigger payment_transaction_audit_event
  after insert or update on public.payment_transactions
  for each row execute function public.capture_payment_transaction_event();

-- The fingerprint is calculated in the database from immutable request fields.
-- A repeated key with a different payload is rejected, never silently reused.
create or replace function public.create_payment_request(
  p_organization_id uuid,
  p_provider public.payment_provider,
  p_direction public.payment_direction,
  p_amount numeric,
  p_internal_reference text,
  p_idempotency_key text,
  p_beneficiary_id uuid default null,
  p_created_by uuid default null,
  p_msisdn text default null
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
  v_fingerprint text;
  v_id uuid;
  v_existing_fingerprint text;
  v_status public.payment_status;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Only trusted backend operations may create payment requests';
  end if;

  if p_organization_id is null
     or p_provider is null
     or p_direction is null
     or p_amount is null
     or p_amount <= 0
     or p_internal_reference is null
     or length(trim(p_internal_reference)) = 0
     or p_idempotency_key is null
     or length(trim(p_idempotency_key)) = 0
     or p_msisdn is null
     or p_msisdn !~ '^258[0-9]{9}
    raise exception 'Incomplete or invalid payment request';
  end if;

  if not exists (
    select 1 from public.organizations o where o.id = p_organization_id
  ) then
    raise exception 'Organization not found';
  end if;

  if p_direction = 'payout' and p_beneficiary_id is null then
    raise exception 'A B2C payout requires a registered beneficiary';
  end if;

  if p_beneficiary_id is not null and not exists (
    select 1 from public.payment_beneficiaries b
    where b.id = p_beneficiary_id
      and b.organization_id = p_organization_id
      and b.is_active
      and (p_direction <> 'payout' or b.phone_e164 = p_msisdn)
  ) then
    raise exception 'Beneficiary is inactive, mismatched or belongs to another organization';
  end if;

  v_fingerprint := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'organization_id', p_organization_id,
          'provider', p_provider,
          'direction', p_direction,
          'amount', round(p_amount::numeric, 2),
          'currency', 'MZN',
          'internal_reference', p_internal_reference,
          'beneficiary_id', p_beneficiary_id,
          'msisdn', p_msisdn,
          'created_by', p_created_by
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.payment_transactions (
    organization_id, provider, direction, status, amount, currency,
    internal_reference, idempotency_key, beneficiary_id, created_by,
    request_fingerprint, msisdn
  ) values (
    p_organization_id, p_provider, p_direction, 'created', p_amount, 'MZN',
    p_internal_reference, p_idempotency_key, p_beneficiary_id, p_created_by,
    v_fingerprint, p_msisdn
  )
  on conflict (idempotency_key) do nothing
  returning id, status into v_id, v_status;

  if v_id is not null then
    return query select v_id, v_status, false;
    return;
  end if;

  select t.id, t.status, t.request_fingerprint
    into v_id, v_status, v_existing_fingerprint
  from public.payment_transactions t
  where t.idempotency_key = p_idempotency_key
  for update;

  if v_id is null then
    raise exception 'Payment request could not be persisted';
  end if;

  if v_existing_fingerprint is distinct from v_fingerprint then
    raise exception 'Idempotency key already used with a different payment request';
  end if;

  return query select v_id, v_status, true;
end;
$$;

revoke all on function public.create_payment_request(
  uuid, public.payment_provider, public.payment_direction, numeric, text, text, uuid, uuid, text
) from public, anon, authenticated;
grant execute on function public.create_payment_request(
  uuid, public.payment_provider, public.payment_direction, numeric, text, text, uuid, uuid, text
) to service_role;

comment on function public.create_payment_request(
  uuid, public.payment_provider, public.payment_direction, numeric, text, text, uuid, uuid, text
) is 'Creates an idempotent payment request for trusted backend use; never initiates a provider call.';

-- Request fingerprints are immutable after creation, including for backend callers.
create or replace function public.guard_payment_request_fingerprint()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.request_fingerprint is distinct from old.request_fingerprint
     or new.msisdn is distinct from old.msisdn then
    raise exception 'Payment request fingerprint and MSISDN are immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_payment_request_fingerprint() from public, anon, authenticated;
drop trigger if exists payment_request_fingerprint_immutable on public.payment_transactions;
create trigger payment_request_fingerprint_immutable
  before update of request_fingerprint, msisdn on public.payment_transactions
  for each row execute function public.guard_payment_request_fingerprint();
 then
    raise exception 'Incomplete or invalid payment request';
  end if;

  if not exists (
    select 1 from public.organizations o where o.id = p_organization_id
  ) then
    raise exception 'Organization not found';
  end if;

  if p_beneficiary_id is not null and not exists (
    select 1 from public.payment_beneficiaries b
    where b.id = p_beneficiary_id
      and b.organization_id = p_organization_id
      and b.is_active
  ) then
    raise exception 'Beneficiary is inactive or belongs to another organization';
  end if;

  v_fingerprint := encode(
    extensions.digest(
      convert_to(
        jsonb_build_object(
          'organization_id', p_organization_id,
          'provider', p_provider,
          'direction', p_direction,
          'amount', round(p_amount::numeric, 2),
          'currency', 'MZN',
          'internal_reference', p_internal_reference,
          'beneficiary_id', p_beneficiary_id
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.payment_transactions (
    organization_id, provider, direction, status, amount, currency,
    internal_reference, idempotency_key, beneficiary_id, created_by,
    request_fingerprint
  ) values (
    p_organization_id, p_provider, p_direction, 'created', p_amount, 'MZN',
    p_internal_reference, p_idempotency_key, p_beneficiary_id, p_created_by,
    v_fingerprint
  )
  on conflict (idempotency_key) do nothing
  returning id, status into v_id, v_status;

  if v_id is not null then
    return query select v_id, v_status, false;
    return;
  end if;

  select t.id, t.status, t.request_fingerprint
    into v_id, v_status, v_existing_fingerprint
  from public.payment_transactions t
  where t.idempotency_key = p_idempotency_key
  for update;

  if v_id is null then
    raise exception 'Payment request could not be persisted';
  end if;

  if v_existing_fingerprint is distinct from v_fingerprint then
    raise exception 'Idempotency key already used with a different payment request';
  end if;

  return query select v_id, v_status, true;
end;
$$;

revoke all on function public.create_payment_request(
  uuid, public.payment_provider, public.payment_direction, numeric, text, text, uuid, uuid
) from public, anon, authenticated;
grant execute on function public.create_payment_request(
  uuid, public.payment_provider, public.payment_direction, numeric, text, text, uuid, uuid
) to service_role;

comment on function public.create_payment_request(
  uuid, public.payment_provider, public.payment_direction, numeric, text, text, uuid, uuid
) is 'Creates an idempotent payment request for trusted backend use; never initiates a provider call.';

-- Request fingerprints are immutable after creation, including for backend callers.
create or replace function public.guard_payment_request_fingerprint()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.request_fingerprint is distinct from old.request_fingerprint
     or new.msisdn is distinct from old.msisdn then
    raise exception 'Payment request fingerprint and MSISDN are immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_payment_request_fingerprint() from public, anon, authenticated;
drop trigger if exists payment_request_fingerprint_immutable on public.payment_transactions;
create trigger payment_request_fingerprint_immutable
  before update of request_fingerprint, msisdn on public.payment_transactions
  for each row execute function public.guard_payment_request_fingerprint();
