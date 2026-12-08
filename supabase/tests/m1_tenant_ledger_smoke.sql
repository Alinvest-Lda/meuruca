-- Reproducible M1 smoke test for tenant isolation, ledger integrity and trusted posting.
-- Run against a disposable Supabase development database with service-level SQL access.
-- All data is rolled back. Fixed UUIDs/emails are reserved for this test only.
begin;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
('11111111-1111-4111-8111-111111111111','authenticated','authenticated','m1-test-a@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"M1 Test A"}'::jsonb,now(),now()),
('22222222-2222-4222-8222-222222222222','authenticated','authenticated','m1-test-b@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"M1 Test B"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','M1 Test Organization A','11111111-1111-4111-8111-111111111111'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','M1 Test Organization B','22222222-2222-4222-8222-222222222222');

insert into public.ledger_accounts(id,scope,organization_id,code,name,account_type)
values
('aaaaaaaa-0001-4000-8000-000000000001','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','CASH','Caixa','asset'),
('aaaaaaaa-0001-4000-8000-000000000002','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','INCOME','Receitas','income'),
('bbbbbbbb-0001-4000-8000-000000000001','organization','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','CASH','Caixa B','asset');

set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select set_config('request.jwt.claim.role','authenticated',true);

insert into public.journal_entries(id,scope,organization_id,reference,description,idempotency_key,created_by)
values
('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','M1-TEST-1','Teste ledger equilibrado','m1-test-ledger-1','11111111-1111-4111-8111-111111111111'),
('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaab','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','M1-TEST-2','Teste ledger desequilibrado','m1-test-ledger-2','11111111-1111-4111-8111-111111111111');

insert into public.journal_lines(journal_entry_id,ledger_account_id,debit,credit)
values
('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0001-4000-8000-000000000001',100,0),
('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0001-4000-8000-000000000002',0,100),
('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaab','aaaaaaaa-0001-4000-8000-000000000001',100,0),
('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaab','aaaaaaaa-0001-4000-8000-000000000002',0,90);

do $$
declare v_rejected boolean := false;
begin
  if (select count(*) from public.organizations) <> 1 then
    raise exception 'Tenant isolation failed for user A';
  end if;
  if (select count(*) from public.journal_entries) <> 2 then
    raise exception 'Ledger read failed for user A';
  end if;

  -- A tenant cannot compose a journal entry using another tenant's account.
  begin
    insert into public.journal_lines(journal_entry_id,ledger_account_id,debit,credit)
    values ('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0001-4000-8000-000000000001',1,0);
  exception when others then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Cross-tenant ledger account reference was accepted'; end if;

  -- Even the owner cannot invoke the trusted posting function directly.
  v_rejected := false;
  begin
    perform private.post_journal_entry('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa');
  exception when others then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Authenticated client posted a journal entry'; end if;
end $$;

reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);

-- Balanced entry posts successfully.
select private.post_journal_entry('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa');

-- Unbalanced entry is rejected.
do $$
declare v_rejected boolean := false;
begin
  begin
    perform private.post_journal_entry('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaab');
  exception when others then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Unbalanced journal entry was posted'; end if;
end $$;

-- A posted entry and its lines cannot be changed or removed.
do $$
declare v_rejected boolean := false;
begin
  begin
    update public.journal_entries
      set description = 'alterado'
      where id = 'aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa';
  exception when others then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Posted journal entry was mutable'; end if;

  v_rejected := false;
  begin
    delete from public.journal_lines
      where journal_entry_id = 'aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa';
  exception when others then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Posted journal lines were deletable'; end if;
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $$ begin
  if (select count(*) from public.organizations) <> 1 then
    raise exception 'Tenant isolation failed for user B';
  end if;
  if (select count(*) from public.journal_entries) <> 0 then
    raise exception 'Cross-tenant ledger leak';
  end if;
end $$;

rollback;
