-- Reproducible M1 smoke test for tenant isolation and trusted ledger posting.
-- Run against a disposable Supabase development database with service-level SQL access.
begin;
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
('11111111-1111-4111-8111-111111111111','authenticated','authenticated','m1-test-a@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"M1 Test A"}'::jsonb,now(),now()),
('22222222-2222-4222-8222-222222222222','authenticated','authenticated','m1-test-b@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"M1 Test B"}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','M1 Test Organization A','11111111-1111-4111-8111-111111111111'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','M1 Test Organization B','22222222-2222-4222-8222-222222222222');
insert into public.ledger_accounts(id,scope,organization_id,code,name,account_type)
values ('aaaaaaaa-0001-4000-8000-000000000001','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','CASH','Caixa','asset'),
       ('aaaaaaaa-0001-4000-8000-000000000002','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','INCOME','Receitas','income'),
       ('bbbbbbbb-0001-4000-8000-000000000001','organization','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','CASH','Caixa','asset');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
insert into public.journal_entries(id,scope,organization_id,reference,description,idempotency_key,created_by)
values ('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','organization','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','M1-TEST-1','Teste ledger','m1-test-ledger-1','11111111-1111-4111-8111-111111111111');
insert into public.journal_lines(journal_entry_id,ledger_account_id,debit,credit)
values ('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0001-4000-8000-000000000001',100,0),
       ('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0001-4000-8000-000000000002',0,100);
do $$ begin
 if (select count(*) from public.organizations) <> 1 then raise exception 'Tenant isolation failed for user A'; end if;
 if (select count(*) from public.journal_entries) <> 1 then raise exception 'Ledger read failed for user A'; end if;
end $$;
reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select private.post_journal_entry('aaaaaaaa-eeee-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$ begin
 if (select count(*) from public.organizations) <> 1 then raise exception 'Tenant isolation failed for user B'; end if;
 if (select count(*) from public.journal_entries) <> 0 then raise exception 'Cross-tenant ledger leak'; end if;
end $$;
rollback;
