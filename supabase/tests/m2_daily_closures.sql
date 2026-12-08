-- Daily closure audit and state transition smoke test.
-- Run only on a disposable development database after M1 migrations through 012 and M2 migrations 013-017.
begin;
insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99990000-0000-4000-8000-000000000021','authenticated','authenticated',
 'm2-daily-close-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
 '{"full_name":"M2 Daily Close Test"}'::jsonb,now(),now());
insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99990000-0000-4000-8000-000000000023','authenticated','authenticated',
 'm2-daily-close-driver@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
 '{"full_name":"M2 Daily Close Driver"}'::jsonb,now(),now());
insert into public.subscription_plans(id,code,name,monthly_price,max_vehicles,is_active,trial_days,is_default)
values ('99990000-0000-4000-8000-000000000022','m2-daily-close-test','M2 Daily Close Test',0,1,true,30,false)
on conflict (code) do nothing;
insert into public.organizations(id,name,owner_user_id)
values ('99990000-0000-4000-8000-000000000021','M2 Daily Close Test Org','99990000-0000-4000-8000-000000000021');
insert into public.organization_memberships(organization_id,user_id,role,is_active)
values ('99990000-0000-4000-8000-000000000021',
        '99990000-0000-4000-8000-000000000023','driver',true);
insert into public.subscriptions(
  organization_id,plan_id,status,current_period_start,current_period_end
)
select '99990000-0000-4000-8000-000000000021',p.id,'active',now()-interval '1 day',now()+interval '30 days'
from public.subscription_plans p where p.code='m2-daily-close-test'
on conflict (organization_id) do update set
  plan_id=excluded.plan_id,status='active',
  current_period_start=excluded.current_period_start,
  current_period_end=excluded.current_period_end;
set local role authenticated;
select set_config('request.jwt.claim.sub','99990000-0000-4000-8000-000000000021',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $m2$
declare
  v_close public.fleet_daily_closures;
  rejected boolean := false;
  rejected_direct_update boolean := false;
  rejected_future_date boolean := false;
  v_test_date date := (now() at time zone 'Africa/Maputo')::date;
begin
  v_close := public.close_fleet_daily_closure(
    '99990000-0000-4000-8000-000000000021',v_test_date,
    '{"activities_completed":3,"income_mzn":1500}'::jsonb,
    '[{"code":"missing_odometer","severity":"warning"}]'::jsonb,
    'Conferido pelo gestor'
  );
  if v_close.status <> 'closed' or v_close.summary->>'activities_completed' <> '3' then
    raise exception 'Daily close snapshot was not persisted';
  end if;
  begin
    update public.fleet_daily_closures set summary = '{"tampered":true}'::jsonb
    where id = v_close.id;
  exception when others then rejected_direct_update := true;
  end;
  if not rejected_direct_update then
    raise exception 'Direct update of a closed snapshot was allowed';
  end if;
  begin
    perform public.close_fleet_daily_closure(
      '99990000-0000-4000-8000-000000000021',v_test_date,
      '{"activities_completed":4}'::jsonb,'[]'::jsonb,null
    );
  exception when others then rejected := true;
  end;
  if not rejected then raise exception 'A closed snapshot was overwritten without reopening'; end if;
  begin
    perform public.close_fleet_daily_closure(
      '99990000-0000-4000-8000-000000000021',
      v_test_date + 1,
      '{"future":true}'::jsonb,'[]'::jsonb,null
    );
  exception when others then rejected_future_date := true;
  end;
  if not rejected_future_date then raise exception 'A future fleet date was closed'; end if;
  v_close := public.reopen_fleet_daily_closure(
    '99990000-0000-4000-8000-000000000021',v_close.id,'Correcção de registos'
  );
  if v_close.status <> 'reopened' then raise exception 'Daily close did not reopen'; end if;
  v_close := public.close_fleet_daily_closure(
    '99990000-0000-4000-8000-000000000021',v_test_date,
    '{"activities_completed":4}'::jsonb,'[]'::jsonb,'Fecho corrigido'
  );
  if v_close.status <> 'closed' or
    (select count(*) from public.fleet_daily_closure_events where closure_id=v_close.id) <> 3 then
    raise exception 'Re-close did not preserve the audit trail';
  end if;
end
$m2$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','99990000-0000-4000-8000-000000000023',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $driver$
declare
  v_visible integer;
  v_rejected boolean := false;
begin
  select count(*) into v_visible from public.fleet_daily_closures;
  if v_visible <> 0 then
    raise exception 'Driver must not read manager-only daily closures';
  end if;
  begin
    perform public.close_fleet_daily_closure(
      '99990000-0000-4000-8000-000000000021',
      (now() at time zone 'Africa/Maputo')::date,
      '{"unauthorized":true}'::jsonb,'[]'::jsonb,null
    );
  exception when insufficient_privilege then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Driver must not close a fleet day';
  end if;
end
$driver$;
rollback;
