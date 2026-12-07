-- M1 subscription gate regression checks (run in Supabase SQL editor as an authenticated test identity).
-- Requires a test organization owned by the authenticated user and at least one subscription row.
do $$
declare
  v_org uuid;
  v_result jsonb;
begin
  select organization_id into v_org
  from public.organization_memberships
  where user_id = auth.uid() and is_active
  order by created_at
  limit 1;

  if v_org is null then
    raise notice 'SKIP: no active organization membership for current test identity';
    return;
  end if;

  v_result := public.check_subscription_access(v_org, 'billing');
  if not coalesce((v_result->>'allowed')::boolean, false) then
    raise exception 'Billing must remain accessible';
  end if;

  -- NULL operation must not bypass the allow-list via SQL three-valued logic.
  begin
    perform public.check_subscription_access(v_org, null);
    raise exception 'NULL operation should have been rejected';
  exception when sqlstate '22023' then
    null;
  end;

  -- A valid user must not inspect subscription state for another tenant.
  begin
    perform public.check_subscription_access(
      '99999999-9999-4999-8999-999999999999'::uuid, 'billing'
    );
    raise exception 'Non-member organization should have been rejected';
  exception when sqlstate '42501' then
    null;
  end;

  begin
    perform public.check_subscription_access(v_org, 'unknown_operation');
    raise exception 'Unknown operation should have been rejected';
  exception when sqlstate '22023' then
    null;
  end;
end $$;
