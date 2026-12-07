-- M1 payment idempotency, beneficiary validation and audit trail smoke test.
-- Prerequisite: apply migrations through 20261208000200_m1_payment_idempotency_events.sql
-- Run only against a disposable Supabase development database. All rows roll back.

begin;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
('33333333-3333-4333-8333-333333333333','authenticated','authenticated','m1-pay-a@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"M1 Payment Test"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','M1 Payment Test Org','33333333-3333-4333-8333-333333333333');

insert into public.payment_beneficiaries(id,organization_id,display_name,phone_e164,provider,is_active)
values ('cccccccc-0001-4000-8000-000000000001',
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        'Beneficiário de teste','+258841234567','mpesa',true);

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);

do $$
declare
  v_first record;
  v_repeat record;
  v_payout record;
  v_rejected boolean := false;
  v_event_count integer;
begin
  -- Regression guard: SECURITY DEFINER ownership must not make an authenticated
  -- JWT appear to be a trusted service caller.
  perform set_config('request.jwt.claim.role','authenticated',true);
  if private.is_trusted_payment_writer() then
    raise exception 'Authenticated JWT was incorrectly treated as trusted';
  end if;
  perform set_config('request.jwt.claim.role','service_role',true);

  -- First C2B request is persisted exactly once.
  select * into v_first
  from public.create_payment_request(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'mpesa','collection',500,'M1-C2B-TEST','m1-idem-c2b-1',
    null,'33333333-3333-4333-8333-333333333333','258841234567'
  );

  if v_first.reused or v_first.payment_status <> 'created' then
    raise exception 'First request was not created as expected';
  end if;

  -- Exact replay returns the same transaction; no second row is created.
  select * into v_repeat
  from public.create_payment_request(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'mpesa','collection',500,'M1-C2B-TEST','m1-idem-c2b-1',
    null,'33333333-3333-4333-8333-333333333333','258841234567'
  );

  if not v_repeat.reused or v_repeat.payment_transaction_id <> v_first.payment_transaction_id then
    raise exception 'Idempotent replay did not return the original transaction';
  end if;

  -- Same key with a different amount must fail.
  v_rejected := false;
  begin
    perform * from public.create_payment_request(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'mpesa','collection',700,'M1-C2B-TEST','m1-idem-c2b-1',
      null,'33333333-3333-4333-8333-333333333333','258841234567'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Idempotency key accepted a different payload'; end if;

  -- Creator must be an active member of the requested tenant.
  v_rejected := false;
  begin
    perform * from public.create_payment_request(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'mpesa','collection',500,'M1-C2B-TEST-2','m1-idem-wrong-creator',
      null,'44444444-4444-4444-8444-444444444444','258841234567'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Non-member creator was accepted'; end if;

  -- Tenant payment creation must never omit creator attribution.
  v_rejected := false;
  begin
    perform * from public.create_payment_request(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'mpesa','collection',500,'M1-C2B-NO-CREATOR','m1-idem-no-creator',
      null,null,'258841234567'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Tenant payment without creator attribution was accepted'; end if;

  -- B2C payout cannot target a number different from the registered beneficiary.
  v_rejected := false;
  begin
    perform * from public.create_payment_request(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'mpesa','payout',250,'M1-B2C-TEST','m1-idem-b2c-wrong-msisdn',
      'cccccccc-0001-4000-8000-000000000001',
      '33333333-3333-4333-8333-333333333333','258821234567'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'B2C beneficiary/MSISDN mismatch was accepted'; end if;

  -- Correct B2C payout request is accepted.
  select * into v_payout
  from public.create_payment_request(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'mpesa','payout',250,'M1-B2C-TEST','m1-idem-b2c-1',
    'cccccccc-0001-4000-8000-000000000001',
    '33333333-3333-4333-8333-333333333333','258841234567'
  );
  if v_payout.reused or v_payout.payment_status <> 'created' then
    raise exception 'Valid B2C payout was not created';
  end if;

  -- Only trusted backend can progress the payment; audit trigger captures every change.
  update public.payment_transactions
    set status = 'pending',
        provider_transaction_id = 'SIM-M1-C2B-TEST'
    where id = v_first.payment_transaction_id;

  update public.payment_transactions
    set status = 'succeeded',
        confirmed_at = now()
    where id = v_first.payment_transaction_id;

  select count(*) into v_event_count
  from public.payment_transaction_events
  where payment_transaction_id = v_first.payment_transaction_id;

  if v_event_count <> 3 then
    raise exception 'Expected created + two status events; found %', v_event_count;
  end if;

  -- Terminal status cannot be reopened.
  v_rejected := false;
  begin
    update public.payment_transactions
      set status = 'pending'
      where id = v_first.payment_transaction_id;
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Succeeded payment was reopened'; end if;

  -- Request identity fields cannot be rewritten after creation.
  v_rejected := false;
  begin
    update public.payment_transactions
      set msisdn = '258821234567'
      where id = v_first.payment_transaction_id;
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Payment MSISDN was mutable'; end if;

  -- Audit events cannot be updated or deleted.
  v_rejected := false;
  begin
    update public.payment_transaction_events
      set failure_code = 'tampered'
      where payment_transaction_id = v_first.payment_transaction_id;
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Payment audit event was mutable'; end if;
end $$;

rollback;
