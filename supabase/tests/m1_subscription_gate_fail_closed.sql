-- M1 subscription gate fail-closed regression test.
-- Run only against a disposable development database. All fixtures roll back.

begin;

-- auth.users is managed by Supabase Auth; create the fixture as the migration-test owner.
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('66666666-6666-4666-8666-666666666666','authenticated','authenticated',
        'm1-gate-null-period@meuruca.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"M1 Gate Test"}'::jsonb,now(),now());

insert into public.subscription_plans (id,code,name,monthly_price,max_vehicles,is_active)
values ('66666666-0001-4000-8000-000000000001','m1-gate-test','M1 Gate Test',1,1,false);

insert into public.organizations(id,name,owner_user_id)
values
 ('66666666-0002-4000-8000-000000000001','M1 Gate Active Null', '66666666-6666-4666-8666-666666666666'),
 ('66666666-0002-4000-8000-000000000002','M1 Gate Trial Null', '66666666-6666-4666-8666-666666666666'),
 ('66666666-0002-4000-8000-000000000003','M1 Gate Grace Null', '66666666-6666-4666-8666-666666666666'),
 ('66666666-0002-4000-8000-000000000004','M1 Gate Future Start', '66666666-6666-4666-8666-666666666666');

insert into public.subscriptions(
  organization_id,plan_id,status,current_period_start,current_period_end
) values
 ('66666666-0002-4000-8000-000000000001','66666666-0001-4000-8000-000000000001','active',now()-interval '1 day',null),
 ('66666666-0002-4000-8000-000000000002','66666666-0001-4000-8000-000000000001','trial',now()-interval '1 day',null),
 ('66666666-0002-4000-8000-000000000003','66666666-0001-4000-8000-000000000001','grace_period',now()-interval '1 day',null),
 ('66666666-0002-4000-8000-000000000004','66666666-0001-4000-8000-000000000001','active',now()+interval '1 day',now()+interval '31 days');

-- Exercise the SECURITY DEFINER gate with a service-role JWT identity.
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);

do $$
declare
  v_org uuid;
  v_result jsonb;
  v_orgs uuid[] := array[
    '66666666-0002-4000-8000-000000000001'::uuid,
    '66666666-0002-4000-8000-000000000002'::uuid,
    '66666666-0002-4000-8000-000000000003'::uuid,
    '66666666-0002-4000-8000-000000000004'::uuid
  ];
begin
  foreach v_org in array v_orgs loop
    v_result := public.check_subscription_access(v_org,'app');
    if coalesce((v_result->>'allowed')::boolean,true)
       or v_result->>'state' <> 'suspended' then
      raise exception 'Invalid subscription period granted app access for organization %',v_org;
    end if;

    v_result := public.check_subscription_access(v_org,'billing');
    if not coalesce((v_result->>'allowed')::boolean,false) then
      raise exception 'Billing must remain available for organization %',v_org;
    end if;
  end loop;
end;
$$;

rollback;
