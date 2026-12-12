-- Server-side idempotent receiver for offline fleet create commands.
-- The client-supplied organization is never treated as authorization.
create table public.fleet_sync_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  idempotency_key text not null check (length(trim(idempotency_key)) between 8 and 160),
  operation text not null,
  payload jsonb not null,
  result jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (organization_id, idempotency_key),
  check (jsonb_typeof(payload) = 'object')
);

create index fleet_sync_receipts_created_idx
  on public.fleet_sync_receipts(organization_id, created_at desc);

alter table public.fleet_sync_receipts enable row level security;
revoke all on public.fleet_sync_receipts from public, anon, authenticated;

drop function if exists public.sync_fleet_operation(uuid,text,jsonb,text);

create or replace function public.sync_fleet_operation(
  p_organization_id uuid,
  p_actor_id uuid,
  p_operation text,
  p_payload jsonb,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.organization_role;
  v_allowed_keys text[];
  v_receipt public.fleet_sync_receipts%rowtype;
  v_result jsonb;
  v_now timestamptz := now();
begin
  if v_actor is null then
    raise exception 'Authentication is required' using errcode = '28000';
  end if;
  if p_organization_id is null then
    raise exception 'Organization is required' using errcode = '22023';
  end if;
  if p_actor_id is null or p_actor_id <> v_actor then
    raise exception 'Actor does not match the authenticated session' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or pg_catalog.octet_length(p_payload::text) > 32768 then
    raise exception 'Payload must be a JSON object up to 32 KB' using errcode = '22023';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) not between 8 and 160 then
    raise exception 'Invalid idempotency key' using errcode = '22023';
  end if;

  select m.role into v_role
  from public.organization_memberships m
  where m.organization_id = p_organization_id
    and m.user_id = v_actor
    and m.is_active;

  if v_role is null
     or v_role not in ('owner','admin','manager')
     or not private.has_fleet_app_access(p_organization_id) then
    raise exception 'No active fleet permission for this organization' using errcode = '42501';
  end if;

  case p_operation
    when 'vehicle.create' then
      v_allowed_keys := array['registration_number','make','model','manufacture_year','vehicle_type','ownership_type','notes'];
    when 'driver.create' then
      v_allowed_keys := array['full_name','phone','licence_number','licence_expiry','notes'];
    when 'assignment.create' then
      v_allowed_keys := array['vehicle_id','driver_id','assignment_type','started_at'];
    when 'activity.create' then
      v_allowed_keys := array['vehicle_id','driver_id','activity_type','status','started_at','origin_label','destination_label','external_reference','notes','odometer_start'];
    when 'maintenance.create' then
      v_allowed_keys := array['vehicle_id','order_type','title','description','supplier_name','odometer_reading','scheduled_date','cost_amount','next_service_odometer','next_service_date'];
    when 'fuel.create' then
      v_allowed_keys := array['vehicle_id','driver_id','filled_at','odometer_reading','fuel_type','litres','unit_price','station_name','is_full_tank','receipt_reference','notes'];
    when 'incident.create' then
      v_allowed_keys := array['vehicle_id','driver_id','incident_type','severity','occurred_at','location_label','description','people_involved','evidence_reference'];
    else
      raise exception 'Unsupported offline fleet operation' using errcode = '22023';
  end case;

  if exists (
    select 1 from jsonb_object_keys(p_payload) as k(key)
    where not (k.key = any(v_allowed_keys))
  ) then
    raise exception 'Payload contains unsupported fields' using errcode = '22023';
  end if;

  -- SECURITY DEFINER bypasses row-level filters; explicitly bind every
  -- referenced fleet entity to the target organization before inserting.
  if p_operation in ('assignment.create','activity.create','maintenance.create','fuel.create','incident.create') then
    if not exists (
      select 1 from public.fleet_vehicles v
      where v.id = (p_payload->>'vehicle_id')::uuid
        and v.organization_id = p_organization_id
    ) then
      raise exception 'Vehicle does not belong to this organization' using errcode = '42501';
    end if;
  end if;
  if p_operation in ('assignment.create','activity.create','fuel.create','incident.create')
     and nullif(p_payload->>'driver_id','') is not null then
    if not exists (
      select 1 from public.fleet_drivers d
      where d.id = (p_payload->>'driver_id')::uuid
        and d.organization_id = p_organization_id
    ) then
      raise exception 'Driver does not belong to this organization' using errcode = '42501';
    end if;
  elsif p_operation = 'assignment.create' then
    raise exception 'Driver is required for an assignment' using errcode = '22023';
  end if;

  insert into public.fleet_sync_receipts(
    organization_id,idempotency_key,operation,payload,created_by
  ) values (
    p_organization_id,trim(p_idempotency_key),p_operation,p_payload,v_actor
  ) on conflict (organization_id,idempotency_key) do nothing;

  select * into v_receipt
  from public.fleet_sync_receipts r
  where r.organization_id = p_organization_id
    and r.idempotency_key = trim(p_idempotency_key)
  for update;

  if v_receipt.operation <> p_operation or v_receipt.payload <> p_payload then
    raise exception 'Idempotency key was already used with a different command' using errcode = '23505';
  end if;
  -- Ownership must be checked before returning a completed idempotent result.
  -- Otherwise another member could replay a known key and read the first actor's row.
  if v_receipt.created_by <> v_actor then
    raise exception 'Idempotency key belongs to another actor' using errcode = '42501';
  end if;
  if v_receipt.result is not null then
    return v_receipt.result;
  end if;

  case p_operation
    when 'vehicle.create' then
      insert into public.fleet_vehicles as inserted(
        organization_id,registration_number,make,model,manufacture_year,
        vehicle_type,ownership_type,notes,created_by
      ) values (
        p_organization_id,upper(trim(p_payload->>'registration_number')),
        nullif(trim(p_payload->>'make'),''),nullif(trim(p_payload->>'model'),''),
        nullif(p_payload->>'manufacture_year','')::integer,
        p_payload->>'vehicle_type',coalesce(nullif(p_payload->>'ownership_type',''),'owned'),
        nullif(trim(p_payload->>'notes'),''),v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;

    when 'driver.create' then
      insert into public.fleet_drivers as inserted(
        organization_id,full_name,phone,licence_number,licence_expiry,notes,created_by
      ) values (
        p_organization_id,trim(p_payload->>'full_name'),
        nullif(trim(p_payload->>'phone'),''),nullif(trim(p_payload->>'licence_number'),''),
        nullif(p_payload->>'licence_expiry','')::date,nullif(trim(p_payload->>'notes'),''),v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;

    when 'assignment.create' then
      insert into public.fleet_vehicle_assignments as inserted(
        organization_id,vehicle_id,driver_id,assignment_type,started_at,created_by
      ) values (
        p_organization_id,(p_payload->>'vehicle_id')::uuid,(p_payload->>'driver_id')::uuid,
        coalesce(nullif(p_payload->>'assignment_type',''),'primary'),
        coalesce(nullif(p_payload->>'started_at','')::timestamptz,v_now),v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;

    when 'activity.create' then
      if coalesce(p_payload->>'status','planned') not in ('planned','in_progress') then
        raise exception 'Unsupported offline activity status' using errcode = '22023';
      end if;
      insert into public.fleet_activities as inserted(
        organization_id,vehicle_id,driver_id,activity_type,status,started_at,origin_label,
        destination_label,external_reference,notes,odometer_start,created_by
      ) values (
        p_organization_id,(p_payload->>'vehicle_id')::uuid,
        nullif(p_payload->>'driver_id','')::uuid,p_payload->>'activity_type',
        coalesce(nullif(p_payload->>'status',''),'planned'),
        nullif(p_payload->>'started_at','')::timestamptz,
        nullif(trim(p_payload->>'origin_label'),''),nullif(trim(p_payload->>'destination_label'),''),
        nullif(trim(p_payload->>'external_reference'),''),nullif(trim(p_payload->>'notes'),''),
        nullif(p_payload->>'odometer_start','')::numeric,v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;

    when 'maintenance.create' then
      insert into public.fleet_maintenance_orders as inserted(
        organization_id,vehicle_id,order_type,title,description,supplier_name,
        odometer_reading,scheduled_date,cost_amount,next_service_odometer,next_service_date,created_by
      ) values (
        p_organization_id,(p_payload->>'vehicle_id')::uuid,p_payload->>'order_type',
        trim(p_payload->>'title'),nullif(trim(p_payload->>'description'),''),
        nullif(trim(p_payload->>'supplier_name'),''),nullif(p_payload->>'odometer_reading','')::numeric,
        nullif(p_payload->>'scheduled_date','')::date,
        coalesce(nullif(p_payload->>'cost_amount','')::numeric,0),
        nullif(p_payload->>'next_service_odometer','')::numeric,
        nullif(p_payload->>'next_service_date','')::date,v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;

    when 'fuel.create' then
      insert into public.fleet_fuel_records as inserted(
        organization_id,vehicle_id,driver_id,filled_at,odometer_reading,fuel_type,
        litres,unit_price,station_name,is_full_tank,receipt_reference,notes,created_by
      ) values (
        p_organization_id,(p_payload->>'vehicle_id')::uuid,
        nullif(p_payload->>'driver_id','')::uuid,
        coalesce(nullif(p_payload->>'filled_at','')::timestamptz,v_now),
        (p_payload->>'odometer_reading')::numeric,
        coalesce(nullif(p_payload->>'fuel_type',''),'diesel'),
        (p_payload->>'litres')::numeric,(p_payload->>'unit_price')::numeric,
        nullif(trim(p_payload->>'station_name'),''),coalesce((p_payload->>'is_full_tank')::boolean,false),
        nullif(trim(p_payload->>'receipt_reference'),''),nullif(trim(p_payload->>'notes'),''),v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;

    when 'incident.create' then
      insert into public.fleet_incidents as inserted(
        organization_id,vehicle_id,driver_id,incident_type,severity,occurred_at,
        location_label,description,people_involved,evidence_reference,reported_by
      ) values (
        p_organization_id,(p_payload->>'vehicle_id')::uuid,
        nullif(p_payload->>'driver_id','')::uuid,p_payload->>'incident_type',
        coalesce(nullif(p_payload->>'severity',''),'medium'),
        (p_payload->>'occurred_at')::timestamptz,
        nullif(trim(p_payload->>'location_label'),''),trim(p_payload->>'description'),
        nullif(trim(p_payload->>'people_involved'),''),nullif(trim(p_payload->>'evidence_reference'),''),v_actor
      ) returning pg_catalog.to_jsonb(inserted) into v_result;
  end case;

  update public.fleet_sync_receipts
  set result = v_result, completed_at = now()
  where id = v_receipt.id;

  return v_result;
end;
$$;

revoke all on function public.sync_fleet_operation(uuid,uuid,text,jsonb,text) from public,anon;
grant execute on function public.sync_fleet_operation(uuid,uuid,text,jsonb,text) to authenticated;
