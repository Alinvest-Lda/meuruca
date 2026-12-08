-- M1 subscription provisioning regression test.
-- Run in a disposable database with at least one auth.users row.
begin;

do $$
declare
  v_user_id uuid;
  v_org_id uuid;
  v_legacy_org_id uuid;
  v_plan_trial uuid;
  v_plan_no_trial uuid;
  v_subscription public.subscriptions%rowtype;
  v_now timestamptz := now();
begin
  -- Isolate the fixture from any pre-existing default plan; rollback restores it.
  update public.subscription_plans set is_default = false where is_default;

  select id into v_user_id from auth.users order by created_at limit 1;
  if v_user_id is null then
    raise notice 'SKIP: no auth.users fixture available';
    return;
  end if;

  -- No default plan: organization is created, but no subscription is fabricated.
  insert into public.organizations(name, owner_user_id)
  values ('M1 provisioning no-plan ' || gen_random_uuid()::text, v_user_id)
  returning id into v_org_id;
  v_legacy_org_id := v_org_id;

  if exists (select 1 from public.subscriptions where organization_id = v_org_id) then
    raise exception 'A subscription must not be invented when no default plan exists';
  end if;

  insert into public.subscription_plans(code, name, monthly_price, max_vehicles, is_active, is_default, trial_days)
  values ('m1-test-trial-' || gen_random_uuid()::text, 'M1 test trial', 0, 1, true, true, 7)
  returning id into v_plan_trial;

  -- Backfill an organization created before the default plan was configured.
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform public.provision_missing_default_subscriptions(500);
  select * into v_subscription from public.subscriptions where organization_id = v_legacy_org_id;
  if not found or v_subscription.plan_id <> v_plan_trial or v_subscription.status <> 'trial' then
    raise exception 'Backfill did not provision the legacy organization from the configured default plan';
  end if;

  insert into public.organizations(name, owner_user_id)
  values ('M1 provisioning trial ' || gen_random_uuid()::text, v_user_id)
  returning id into v_org_id;

  select * into v_subscription from public.subscriptions where organization_id = v_org_id;
  if not found or v_subscription.plan_id <> v_plan_trial or v_subscription.status <> 'trial' then
    raise exception 'Configured trial plan was not provisioned correctly';
  end if;
  if v_subscription.current_period_end is null
     or v_subscription.current_period_end < v_now + interval '6 days'
     or v_subscription.current_period_end > v_now + interval '8 days' then
    raise exception 'Trial period does not match the configured seven days';
  end if;

  update public.subscription_plans set is_default = false where id = v_plan_trial;
  insert into public.subscription_plans(code, name, monthly_price, max_vehicles, is_active, is_default, trial_days)
  values ('m1-test-no-trial-' || gen_random_uuid()::text, 'M1 test no trial', 0, 1, true, true, 0)
  returning id into v_plan_no_trial;

  insert into public.organizations(name, owner_user_id)
  values ('M1 provisioning no trial ' || gen_random_uuid()::text, v_user_id)
  returning id into v_org_id;

  select * into v_subscription from public.subscriptions where organization_id = v_org_id;
  if not found or v_subscription.plan_id <> v_plan_no_trial or v_subscription.status <> 'suspended' then
    raise exception 'Zero-day trial must provision a restricted subscription pending activation';
  end if;
  if v_subscription.current_period_end is not null then
    raise exception 'No-trial subscription must not receive an invented period end';
  end if;
end $$;

rollback;
