-- M1 purpose-to-ledger mapping smoke test.
-- Prerequisite: migrations through 20261208000600.
-- Run only against a disposable development database; all changes roll back.

begin;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('66666666-6666-4666-8666-666666666666','authenticated','authenticated',
        'm1-account-mapping@meuruca.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"M1 Account Mapping Test"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values ('abababab-abab-4bab-8bab-abababababab',
        'M1 Account Mapping Test Org',
        '66666666-6666-4666-8666-666666666666');

insert into public.organizations(id,name,owner_user_id)
values ('bcbcbcbc-bcbc-4bcb-8bcb-bcbcbcbcbcbc',
        'M1 Account Mapping Foreign Org',
        '66666666-6666-4666-8666-666666666666');

insert into public.ledger_accounts(id,scope,organization_id,code,name,account_type)
values
('abababab-0001-4000-8000-000000000001','organization','abababab-abab-4bab-8bab-abababababab','1101','M-Pesa a receber','asset'),
('abababab-0001-4000-8000-000000000002','organization','abababab-abab-4bab-8bab-abababababab','4101','Receitas de viagens','income'),
('bcbcbcbc-0001-4000-8000-000000000001','organization','bcbcbcbc-bcbc-4bcb-8bcb-bcbcbcbcbcbc','1101','Conta externa','asset');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);

-- Even when a client supplies forged audit identities, the authenticated
-- actor in the JWT must be recorded by the mapping trigger.
insert into public.payment_account_mappings(
  organization_id,purpose_code,direction,debit_account_id,credit_account_id,
  created_by,updated_by
) values (
  'abababab-abab-4bab-8bab-abababababab','trip_income','collection',
  'abababab-0001-4000-8000-000000000001',
  'abababab-0001-4000-8000-000000000002',
  '99999999-9999-4999-8999-999999999999',
  '99999999-9999-4999-8999-999999999999'
);

do $$
declare
  v_request record;
  v_event record;
  v_post record;
  v_replay record;
  v_rejected boolean := false;
  v_purpose text;
begin
  if not exists (
    select 1 from public.payment_account_mappings
    where organization_id = 'abababab-abab-4bab-8bab-abababababab'
      and purpose_code = 'trip_income'
      and created_by = '66666666-6666-4666-8666-666666666666'
      and updated_by = '66666666-6666-4666-8666-666666666666'
  ) then
    raise exception 'Payment mapping audit attribution did not use the authenticated actor';
  end if;

  select * into v_request
  from public.create_payment_request(
    'abababab-abab-4bab-8bab-abababababab',
    'mpesa','collection',750,'M1-MAPPED-TRIP-001','m1-mapped-trip-key',
    null,'66666666-6666-4666-8666-666666666666','258841234567'
  );

  -- Provider lifecycle is created -> pending -> succeeded. Keep the
  -- same provider transaction identity across both authenticated events.
  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-mapped-trip-pending','M1-MAPPED-TRIP-001',
    'SIM-M1-MAPPED-TRIP','pending',750,'EXT-M1-MAPPED-TRIP',null
  );

  if v_event.payment_status <> 'pending' then
    raise exception 'Initial provider pending event was not applied';
  end if;

  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-mapped-trip-success','M1-MAPPED-TRIP-001',
    'SIM-M1-MAPPED-TRIP','succeeded',750,'EXT-M1-MAPPED-TRIP',null
  );

  if v_event.payment_status <> 'succeeded' then
    raise exception 'Successful provider result was not applied';
  end if;

  select * into v_post
  from public.post_confirmed_payment_by_purpose(
    v_request.payment_transaction_id,'trip_income','Receitas de viagem - teste'
  );

  if v_post.reused then
    raise exception 'First purpose-based posting unexpectedly reused a journal entry';
  end if;

  select purpose_code into v_purpose
  from public.payment_ledger_postings
  where payment_transaction_id = v_request.payment_transaction_id;

  if v_purpose <> 'trip_income' then
    raise exception 'Payment purpose was not persisted with its ledger posting';
  end if;

  select * into v_replay
  from public.post_confirmed_payment_by_purpose(
    v_request.payment_transaction_id,'trip_income','Receitas de viagem - teste'
  );

  if not v_replay.reused or v_replay.journal_entry_id <> v_post.journal_entry_id then
    raise exception 'Purpose-based posting replay was not idempotent';
  end if;

  -- A purpose without an active mapping cannot be posted.
  v_rejected := false;
  begin
    perform * from public.post_confirmed_payment_by_purpose(
      v_request.payment_transaction_id,'delivery_income','Receitas de entrega'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Unconfigured business purpose was accepted';
  end if;

  -- Mapping cannot reference another tenant's ledger account.
  v_rejected := false;
  begin
    insert into public.payment_account_mappings(
      organization_id,purpose_code,direction,debit_account_id,credit_account_id
    ) values (
      'abababab-abab-4bab-8bab-abababababab','other_income','collection',
      'bcbcbcbc-0001-4000-8000-000000000001',
      'abababab-0001-4000-8000-000000000002'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Cross-tenant ledger account mapping was accepted';
  end if;
end $$;

rollback;
