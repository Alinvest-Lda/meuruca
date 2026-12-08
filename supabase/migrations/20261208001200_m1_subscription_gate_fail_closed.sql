-- M1: fail closed when a subscription has no valid current billing period.
-- Billing, subscription, support and essential operations remain available.

create or replace function public.check_subscription_access(
  p_organization_id uuid,
  p_operation text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription public.subscriptions%rowtype;
  v_now timestamptz := now();
  v_allowed boolean := false;
  v_access_state text := 'no_subscription';
  v_grace_until timestamptz;
  v_restricted_operation boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_organization_id is null
     or not private.is_org_member(p_organization_id) then
    raise exception 'Organization access denied' using errcode = '42501';
  end if;

  if p_operation is null
     or p_operation not in ('app','billing','subscription','support','essential') then
    raise exception 'Unknown operation' using errcode = '22023';
  end if;

  v_restricted_operation := p_operation in ('billing','subscription','support','essential');

  select * into v_subscription
  from public.subscriptions
  where organization_id = p_organization_id;

  if not found then
    v_allowed := v_restricted_operation;
  elsif v_subscription.status in ('cancelled','suspended') then
    v_access_state := v_subscription.status;
    v_allowed := v_restricted_operation;
  elsif v_subscription.status in ('trial','active','grace_period') then
    -- A missing start/end or a future start is an incomplete/invalid period.
    -- Never interpret NULL as an unlimited subscription.
    if v_subscription.current_period_start is null
       or v_subscription.current_period_end is null
       or v_subscription.current_period_start > v_now then
      v_access_state := 'suspended';
      v_allowed := v_restricted_operation;
    elsif v_now <= v_subscription.current_period_end then
      v_access_state := case
        when v_subscription.status = 'trial' then 'trial'
        else 'active'
      end;
      v_allowed := true;
    else
      v_grace_until := v_subscription.current_period_end + interval '5 days';
      if v_now <= v_grace_until then
        v_access_state := 'grace_period';
        v_allowed := true;
      else
        v_access_state := 'suspended';
        v_allowed := v_restricted_operation;
      end if;
    end if;
  else
    v_access_state := 'suspended';
    v_allowed := v_restricted_operation;
  end if;

  return jsonb_build_object(
    'allowed', v_allowed,
    'state', v_access_state,
    'organization_id', p_organization_id,
    'operation', p_operation,
    'period_end', v_subscription.current_period_end,
    'grace_until', v_grace_until,
    'server_time', v_now,
    'timezone', 'Africa/Maputo'
  );
end;
$$;

revoke all on function public.check_subscription_access(uuid,text) from public, anon;
grant execute on function public.check_subscription_access(uuid,text) to authenticated, service_role;

comment on function public.check_subscription_access(uuid,text) is
'Server-authoritative subscription gate. Missing/future billing periods fail closed for app access; billing, subscription, support and essential operations remain available.';
