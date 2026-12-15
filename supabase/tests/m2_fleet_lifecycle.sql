-- M2 vehicle/driver lifecycle and history smoke test.
-- Run only on a disposable database after M1 migrations through 012 and M2 migrations 013 and 016.
begin;
insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99990000-0000-4000-8000-000000000011','authenticated','authenticated',
 'm2-lifecycle-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
 '{"full_name":"M2 Lifecycle Test"}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values ('99990000-0000-4000-8000-000000000011','M2 Lifecycle Test Org','99990000-0000-4000-8000-000000000011');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.fleet_vehicles(id,organization_id,registration_number,vehicle_type,ownership_type,created_by)
values ('99990000-0000-4000-8000-000000000111','99990000-0000-4000-8000-000000000011','M2-LIFE-01','car','owned','99990000-0000-4000-8000-000000000011');
insert into public.fleet_drivers(id,organization_id,full_name,created_by)
values ('99990000-0000-4000-8000-000000000112','99990000-0000-4000-8000-000000000011','Motorista M2 Lifecycle','99990000-0000-4000-8000-000000000011');
update public.fleet_vehicles set status='maintenance'
where id='99990000-0000-4000-8000-000000000111';
update public.fleet_vehicles set status='active',notes='Revisão concluída'
where id='99990000-0000-4000-8000-000000000111';
update public.fleet_drivers set status='suspended'
where id='99990000-0000-4000-8000-000000000112';
update public.fleet_drivers set status='active',phone='+258841234567'
where id='99990000-0000-4000-8000-000000000112';
do $m2$
declare rejected boolean := false;
begin
 if (select count(*) from public.fleet_entity_history
     where entity_id in ('99990000-0000-4000-8000-000000000111','99990000-0000-4000-8000-000000000112')) < 6 then
   raise exception 'Lifecycle history did not capture create and update events';
 end if;
 begin
   update public.fleet_vehicles set status='unknown'
   where id='99990000-0000-4000-8000-000000000111';
 exception when others then rejected := true;
 end;
 if not rejected then raise exception 'Invalid vehicle status was accepted'; end if;
end
$m2$;
rollback;
