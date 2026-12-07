-- M1: data-driven default subscription provisioning.
-- No price, vehicle cap, or trial duration is seeded by this migration.

alter table public.subscription_plans
  add column if not exists trial_days integer,
  add column if not exists is_default boolean not null default false;

alter table public.subscription_plans
  add constraint subscription_plans_trial_days_check
  check (trial_days is null or trial_days between 0 and 365);

create unique index if not exists subscription_plans_single_active_default
  on public.subscription_plans (is_default)
  where is_active and is_default;

create or replace function private.provision_default_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_now timestamptz := now();
begin
  select p.* into v_plan
  from public.subscription_plans p
  where p.is_active and p.is_default
  limit 1;

  -- Until the business configures a default plan and trial duration,
  -- onboarding may complete but application access remains denied by the gate.
  if not found or v_plan.trial_days is null then
    return new;
  end if;

  insert into public.subscriptions (
    organization_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    grace_period_ends_at
  ) values (
    new.id,
    v_plan.id,
    case when v_plan.trial_days > 0 then 'trial' else 'suspended' end,
    v_now,
    case when v_plan.trial_days > 0
      then v_now + make_interval(days => v_plan.trial_days)
      else null
    end,
    null
  )
  on conflict (organization_id) do nothing;

  return new;
end;
$$;

revoke all on function private.provision_default_subscription() from public, anon, authenticated;

drop trigger if exists organization_default_subscription on public.organizations;
create trigger organization_default_subscription
  after insert on public.organizations
  for each row execute function private.provision_default_subscription();

comment on column public.subscription_plans.trial_days is
  'Configured trial length in days. NULL means the plan is not ready for automatic provisioning; 0 means no trial.';
comment on column public.subscription_plans.is_default is
  'Marks the single active plan automatically assigned to newly created organizations.';
comment on function private.provision_default_subscription() is
  'Assigns the configured active default plan to new organizations. Does not invent commercial terms; without a configured plan/trial, no subscription is created and the server-side app gate remains closed.';
