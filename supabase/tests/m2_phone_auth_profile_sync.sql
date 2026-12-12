-- M2 phone-auth profile synchronization smoke test.
-- Prerequisites: M1 identity migration and M2 migration 20261208001900.
-- Run only on a disposable development database; all changes are rolled back.

begin;

insert into auth.users (
  id, aud, role, email, phone, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at
) values (
  '99970000-0000-4000-8000-000000000001',
  'authenticated',
  'authenticated',
  'm2-phone-auth-test@meuruca.invalid',
  '+258841234567',
  '{"provider":"phone","providers":["phone"]}'::jsonb,
  '{"full_name":"M2 Phone Auth Test"}'::jsonb,
  now(),
  now()
);

do $insert_sync$
begin
  if not exists (
    select 1 from public.profiles
    where id = '99970000-0000-4000-8000-000000000001'
      and phone = '+258841234567'
      and full_name = 'M2 Phone Auth Test'
  ) then
    raise exception 'New phone-auth user was not synchronized to profiles';
  end if;
end
$insert_sync$;

update auth.users
set phone = '+258821234567', updated_at = now()
where id = '99970000-0000-4000-8000-000000000001';

do $update_sync$
begin
  if not exists (
    select 1 from public.profiles
    where id = '99970000-0000-4000-8000-000000000001'
      and phone = '+258821234567'
  ) then
    raise exception 'Changed Auth phone was not synchronized to profiles';
  end if;
end
$update_sync$;

rollback;
