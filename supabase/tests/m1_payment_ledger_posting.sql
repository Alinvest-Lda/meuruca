-- M1 confirmed-payment ledger posting smoke test.
-- Prerequisite: apply migrations through 20261208001100_m1_payment_ledger_reversal.sql.
-- Run only against a disposable development database. All rows roll back.

begin;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('55555555-5555-4555-8555-555555555555','authenticated','authenticated',
        'm1-ledger-posting@meuruca.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"M1 Ledger Posting Test"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        'M1 Ledger Posting Test Org',
        '55555555-5555-4555-8555-555555555555');

insert into public.ledger_accounts(id,scope,organization_id,code,name,account_type)
values
('eeeeeeee-0001-4000-8000-000000000001','organization','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','1101','M-Pesa a receber','asset'),
('eeeeeeee-0001-4000-8000-000000000002','organization','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','4101','Receitas de serviços','income');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);

insert into public.payment_account_mappings(
  organization_id,purpose_code,direction,debit_account_id,credit_account_id
) values (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','trip_income','collection',
  'eeeeeeee-0001-4000-8000-000000000001',
  'eeeeeeee-0001-4000-8000-000000000002'
);

do $$
declare
  v_payment record;
  v_event record;
  v_posting record;
  v_replay record;
  v_line_count integer;
  v_debits numeric(18,2);
  v_credits numeric(18,2);
  v_rejected boolean := false;
  v_pending record;
  v_pending_event record;
  v_success_event record;
  v_reversal_event record;
  v_reversal_event_replay record;
  v_reversal record;
  v_reversal_replay record;
  v_reversal_lines integer;
  v_reversal_debits numeric(18,2);
  v_reversal_credits numeric(18,2);
begin
  select * into v_payment
  from public.create_payment_request(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'mpesa','collection',500,'M1-LEDGER-POST-TEST','m1-ledger-post-key',
    null,'55555555-5555-4555-8555-555555555555','258841234567'
  );

  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-ledger-post-success','M1-LEDGER-POST-TEST',
    'SIM-M1-LEDGER-POST','succeeded',500,'EXT-M1-LEDGER-POST',null
  );

  if v_event.payment_status <> 'succeeded' then
    raise exception 'Payment was not confirmed before ledger posting';
  end if;

  select * into v_posting
  from public.post_confirmed_payment_by_purpose(
    v_payment.payment_transaction_id,
    'trip_income',
    'Cobrança confirmada - teste de integração'
  );

  if v_posting.reused then
    raise exception 'First ledger posting unexpectedly reused an existing entry';
  end if;

  select * into v_replay
  from public.post_confirmed_payment_by_purpose(
    v_payment.payment_transaction_id,
    'trip_income',
    'Cobrança confirmada - teste de integração'
  );

  if not v_replay.reused or v_replay.journal_entry_id <> v_posting.journal_entry_id then
    raise exception 'Ledger posting replay did not return the original journal entry';
  end if;

  select count(*), coalesce(sum(debit),0), coalesce(sum(credit),0)
    into v_line_count, v_debits, v_credits
  from public.journal_lines
  where journal_entry_id = v_posting.journal_entry_id;

  if v_line_count <> 2 or v_debits <> 500 or v_credits <> 500 then
    raise exception 'Ledger entry is not a balanced two-line posting';
  end if;

  if not exists (
    select 1 from public.journal_entries
    where id = v_posting.journal_entry_id and status = 'posted'
  ) then
    raise exception 'Ledger entry was not posted';
  end if;

  -- A pending payment cannot be posted.
  select * into v_pending
  from public.create_payment_request(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'mpesa','collection',200,'M1-LEDGER-PENDING-TEST','m1-ledger-pending-key',
    null,'55555555-5555-4555-8555-555555555555','258841234567'
  );

  select * into v_pending_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-ledger-pending','M1-LEDGER-PENDING-TEST',
    'SIM-M1-LEDGER-PENDING','pending',200,'EXT-M1-LEDGER-PENDING',null
  );

  v_rejected := false;
  begin
    perform * from public.post_confirmed_payment_by_purpose(
      v_pending.payment_transaction_id,
      'trip_income',
      'Tentativa de lançamento pendente'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'A pending payment was posted to the ledger';
  end if;

  -- Confirmed payment posting cannot be replayed under a different purpose.
  select * into v_success_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-ledger-pending-success','M1-LEDGER-PENDING-TEST',
    'SIM-M1-LEDGER-PENDING','succeeded',200,'EXT-M1-LEDGER-PENDING',null
  );

  v_rejected := false;
  begin
    perform * from public.post_confirmed_payment_by_purpose(
      v_payment.payment_transaction_id,
      'delivery_income',
      'Tentativa de reclassificação'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'A posted payment was reclassified under a different purpose';
  end if;

  -- A provider-confirmed reversal automatically creates a compensating journal.
  select * into v_reversal_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-ledger-post-reversal','M1-LEDGER-POST-TEST',
    'SIM-M1-LEDGER-POST','reversed',500,'EXT-M1-LEDGER-POST',null
  );
  if v_reversal_event.payment_status <> 'reversed' then
    raise exception 'Provider reversal event was not applied';
  end if;

  select * into v_reversal_event_replay
  from public.apply_payment_provider_event(
    'mpesa','evt-m1-ledger-post-reversal','M1-LEDGER-POST-TEST',
    'SIM-M1-LEDGER-POST','reversed',500,'EXT-M1-LEDGER-POST',null
  );
  if not v_reversal_event_replay.reused
     or v_reversal_event_replay.payment_transaction_id <> v_payment.payment_transaction_id then
    raise exception 'Duplicate provider reversal event was not idempotent';
  end if;

  select r.reversal_journal_entry_id into v_reversal
  from public.payment_ledger_reversals r
  where r.payment_transaction_id = v_payment.payment_transaction_id;
  if v_reversal.reversal_journal_entry_id is null then
    raise exception 'Provider reversal did not create a compensating ledger entry';
  end if;

  select count(*), coalesce(sum(debit),0), coalesce(sum(credit),0)
    into v_reversal_lines, v_reversal_debits, v_reversal_credits
  from public.journal_lines
  where journal_entry_id = v_reversal.reversal_journal_entry_id;

  if v_reversal_lines <> 2
     or v_reversal_debits <> 500
     or v_reversal_credits <> 500 then
    raise exception 'Compensating journal is not balanced';
  end if;

  if not exists (
    select 1 from public.journal_entries
    where id = v_reversal.reversal_journal_entry_id
      and status = 'posted'
      and reverses_entry_id = v_posting.journal_entry_id
  ) then
    raise exception 'Compensating journal is not linked to the original posted entry';
  end if;

  select * into v_reversal_replay
  from public.reverse_payment_ledger_posting(
    v_payment.payment_transaction_id,
    'Repetição do pedido de estorno'
  );
  if not v_reversal_replay.reused
     or v_reversal_replay.reversal_journal_entry_id <> v_reversal.reversal_journal_entry_id then
    raise exception 'Repeated reversal did not reuse the original compensating journal';
  end if;
end $;

rollback;
