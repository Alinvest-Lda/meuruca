-- Server-side offline fleet receiver tests. Disposable DB only.
begin;
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('a1100000-0000-4000-8000-000000000001','authenticated','authenticated','sync-owner@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"Sync Owner"}'::jsonb,now(),now()),
 ('a1100000-0000-4000-8000-000000000002','authenticated','authenticated','sync-manager@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"Sync Manager"}'::jsonb,now(),now()),
 ('a1100000-0000-4000-8000-000000000003','authenticated','authenticated','sync-outsider@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{"full_name":"Sync Outsider"}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values
 ('a1100000-0000-4000-8000-000000000010','Offline Sync Test','a1100000-0000-4000-8000-000000000001'),
 ('a1100000-0000-4000-8000-000000000011','Other Fleet Test','a1100000-0000-4000-8000-000000000002');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.organization_memberships(organization_id,user_id,role,is_active)
values ('a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000002','manager',true);
insert into public.subscription_plans(id,code,name,monthly_price,max_vehicles)
values ('a1100000-0000-4000-8000-000000000020','sync-test','Sync Test',0,10);
insert into public.subscriptions(organization_id,plan_id,status,current_period_start,current_period_end)
values ('a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000020','active',now()-interval '1 day',now()+interval '30 days');
insert into public.fleet_vehicles(id,organization_id,registration_number,vehicle_type,ownership_type)
values
 ('a1100000-0000-4000-8000-000000000030','a1100000-0000-4000-8000-000000000010','SYNC-BASE','car','owned'),
 ('a1100000-0000-4000-8000-000000000031','a1100000-0000-4000-8000-000000000011','FOREIGN-BASE','car','owned');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $sync$
declare
 v_first jsonb;
 v_second jsonb;
 v_rejected boolean := false;
begin
 v_first := public.sync_fleet_operation(
  'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000001','vehicle.create',
  '{"registration_number":"SYNC-001","vehicle_type":"car","ownership_type":"owned"}'::jsonb,
  'sync-key-0001'
 );
 v_second := public.sync_fleet_operation(
  'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000001','vehicle.create',
  '{"registration_number":"SYNC-001","vehicle_type":"car","ownership_type":"owned"}'::jsonb,
  'sync-key-0001'
 );
 if v_first->>'id' is distinct from v_second->>'id' then
  raise exception 'Idempotent replay did not return the original record';
 end if;
 if (select count(*) from public.fleet_vehicles where organization_id='a1100000-0000-4000-8000-000000000010' and registration_number='SYNC-001') <> 1 then
  raise exception 'Idempotent replay created duplicate vehicles';
 end if;

 -- A different active member in the same organization must not read a receipt
 -- created by the first actor, even when it knows the exact idempotency key.
 perform set_config('request.jwt.claim.sub','a1100000-0000-4000-8000-000000000002',true);
 v_rejected := false;
 begin
  perform public.sync_fleet_operation(
   'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000002','vehicle.create',
   '{"registration_number":"SYNC-001","vehicle_type":"car","ownership_type":"owned"}'::jsonb,
   'sync-key-0001'
  );
 exception when insufficient_privilege then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Another organization member read a different actor receipt'; end if;
 perform set_config('request.jwt.claim.sub','a1100000-0000-4000-8000-000000000001',true);

 v_rejected := false;
 begin
  perform public.sync_fleet_operation(
   'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000001','vehicle.create',
   '{"registration_number":"SYNC-002","vehicle_type":"car","ownership_type":"owned"}'::jsonb,
   'sync-key-0001'
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Reused key with a different payload was accepted'; end if;

 v_rejected := false;
 begin
  perform public.sync_fleet_operation(
   'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000001','fleet.delete',
   '{}'::jsonb,'sync-key-0002'
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Unsupported operation was accepted'; end if;

 v_rejected := false;
 begin
  perform public.sync_fleet_operation(
   'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000001','vehicle.create',
   '{"registration_number":"SYNC-003","vehicle_type":"car","ownership_type":"owned","created_by":"a1100000-0000-4000-8000-000000000002"}'::jsonb,
   'sync-key-0003'
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Client-supplied actor field was accepted'; end if;

 v_rejected := false;
 begin
  perform public.sync_fleet_operation(
   'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000001','fuel.create',
   '{"vehicle_id":"a1100000-0000-4000-8000-000000000031","odometer_reading":100,"fuel_type":"diesel","litres":20,"unit_price":90}'::jsonb,
   'sync-key-cross-org'
  );
 exception when insufficient_privilege then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Cross-organization vehicle reference was accepted'; end if;
end $sync$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1100000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $outsider$
declare v_rejected boolean := false;
begin
 begin
  perform public.sync_fleet_operation(
   'a1100000-0000-4000-8000-000000000010','a1100000-0000-4000-8000-000000000003','vehicle.create',
   '{"registration_number":"SYNC-OUT","vehicle_type":"car","ownership_type":"owned"}'::jsonb,
   'sync-key-outside'
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Non-member was allowed to sync into another organization'; end if;
end $outsider$;
rollback;
