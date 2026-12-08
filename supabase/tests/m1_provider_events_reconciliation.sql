-- M1 provider event replay and reconciliation smoke test.
-- Apply migrations through 20261208000300 before running.
-- Use only a disposable development database; the transaction is rolled back.

begin;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('33333333-3333-4333-8333-333333333333','authenticated','authenticated',
        'm1-provider-event@meuruca.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"M1 Provider Event Test"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        'M1 Provider Event Test Org',
        '33333333-3333-4333-8333-333333333333');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);

do $$
declare
  v_request record;
  v_event record;
  v_replay record;
  v_rejected boolean;
  v_audit_count integer;
  v_event_count integer;
  v_candidates integer;
begin
  select * into v_request
  from public.create_payment_request(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'mpesa','collection',500,'M1-PROVIDER-EVENT-TEST','m1-provider-event-key',
    null,'33333333-3333-4333-8333-333333333333','258841234567'
  );

  -- First authenticated provider result is accepted.
  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-pending-001','M1-PROVIDER-EVENT-TEST',
    'SIM-M1-PROVIDER-001','pending',500,'EXT-M1-001',null
  );

  if v_event.payment_status <> 'pending' or v_event.reused then
    raise exception 'First provider event was not applied';
  end if;

  -- Exact replay is idempotent and does not create another event.
  select * into v_replay
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-pending-001','M1-PROVIDER-EVENT-TEST',
    'SIM-M1-PROVIDER-001','pending',500,'EXT-M1-001',null
  );

  if not v_replay.reused or v_replay.payment_transaction_id <> v_request.payment_transaction_id then
    raise exception 'Provider event replay was not idempotent';
  end if;

  -- Reusing provider event ID with a different payload is rejected.
  v_rejected := false;
  begin
    perform * from public.apply_payment_provider_event(
      'mpesa','evt-m1-pending-001','M1-PROVIDER-EVENT-TEST',
      'SIM-M1-PROVIDER-001','succeeded',500,'EXT-M1-001',null
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Provider event ID accepted a different payload'; end if;

  -- A mismatched amount is rejected.
  v_rejected := false;
  begin
    perform * from public.apply_payment_provider_event(
      'mpesa','evt-m1-wrong-amount','M1-PROVIDER-EVENT-TEST',
      'SIM-M1-PROVIDER-001','succeeded',900,'EXT-M1-001',null
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Mismatched provider amount was accepted'; end if;

  -- A different provider transaction reference is rejected.
  v_rejected := false;
  begin
    perform * from public.apply_payment_provider_event(
      'mpesa','evt-m1-wrong-ref','M1-PROVIDER-EVENT-TEST',
      'SIM-M1-OTHER-TRANSACTION','succeeded',500,'EXT-M1-001',null
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Mismatched provider transaction reference was accepted'; end if;

  -- Definitive result transitions pending -> succeeded.
  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-success-001','M1-PROVIDER-EVENT-TEST',
    'SIM-M1-PROVIDER-001','succeeded',500,'EXT-M1-001',null
  );

  if v_event.payment_status <> 'succeeded' then
    raise exception 'Successful provider result was not applied';
  end if;

  -- A late/stale pending event with a new provider event ID must not reopen
  -- a payment that has already reached succeeded.
  v_rejected := false;
  begin
    perform * from public.apply_payment_provider_event(
      'mpesa','evt-m1-stale-pending','M1-PROVIDER-EVENT-TEST',
      'SIM-M1-PROVIDER-001','pending',500,'EXT-M1-001',null
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'A stale pending provider event reopened a succeeded payment';
  end if;

  if not exists (
    select 1 from public.payment_transactions
    where id = v_request.payment_transaction_id and status = 'succeeded'
  ) then
    raise exception 'Rejected stale provider event changed the payment status';
  end if;

  select count(*) into v_event_count
  from public.payment_provider_events
  where payment_transaction_id = v_request.payment_transaction_id;
  if v_event_count <> 2 then
    raise exception 'Expected two unique provider events; found %', v_event_count;
  end if;

  select count(*) into v_audit_count
  from public.payment_transaction_events
  where payment_transaction_id = v_request.payment_transaction_id;
  if v_audit_count <> 3 then
    raise exception 'Expected creation + pending + succeeded audit events; found %', v_audit_count;
  end if;

  select count(*) into v_candidates
  from public.list_payment_reconciliation_candidates(60,100);
  if v_candidates <> 0 then
    raise exception 'Terminal payment unexpectedly appeared in reconciliation queue';
  end if;

  -- Invalid bounds must be rejected.
  v_rejected := false;
  begin
    perform * from public.list_payment_reconciliation_candidates(5,100);
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Unsafe reconciliation age bound was accepted'; end if;
end $$;

rollback;
