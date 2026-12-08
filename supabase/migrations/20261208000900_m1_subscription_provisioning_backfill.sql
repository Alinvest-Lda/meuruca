-- M1: controlled backfill for organizations created before default-plan setup.
-- This operation is deliberately backend-only and does not invent commercial terms.

create or replace function public.provision_missing_default_subscriptions(
  p_limit integer default 100
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_now timestamptz := now();
  v_inserted integer := 0;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Only trusted backend operations may provision subscriptions';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'Subscription provisioning batch size must be between 1 and 500';
  end if;

  select p.* into v_plan
  from public.subscription_plans p
  where p.is_active and p.is_default and p.trial_days is not null
  limit 1
  for share;

  -- No configured commercial plan: safely do nothing.
  if not found then
    return 0;
  end if;

  insert into public.subscriptions (
    organization_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    grace_period_ends_at
  )
  select
    o.id,
    v_plan.id,
    case when v_plan.trial_days > 0 then 'trial' else 'suspended' end,
    v_now,
    case when v_plan.trial_days > 0
      then v_now + make_interval(days => v_plan.trial_days)
      else null
    end,
    null
  from public.organizations o
  where not exists (
    select 1
    from public.subscriptions s
    where s.organization_id = o.id
  )
  order by o.created_at, o.id
  limit p_limit
  on conflict (organization_id) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

revoke all on function public.provision_missing_default_subscriptions(integer)
  from public, anon, authenticated;
grant execute on function public.provision_missing_default_subscriptions(integer)
  to service_role;

comment on function public.provision_missing_default_subscriptions(integer) is
'Backend-only, bounded backfill for organizations created before default-plan configuration. Uses only the active configured default plan and its trial_days; does not create pricing or vehicle limits.';
