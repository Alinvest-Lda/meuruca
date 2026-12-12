-- M2 maintenance and fuel smoke test.
-- Prerequisites: M1 migrations through 20261208001200 and M2 migrations
-- 20261208001300_m2_fleet_operations_foundation.sql and
-- 20261208001400_m2_maintenance_fuel.sql.
-- Run only on a disposable development database. All changes are rolled back.

begin;

insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
('99990000-0000-4000-8000-000000000001','authenticated','authenticated',
 'm2-maintenance-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
 '{"full_name":"M2 Maintenance Test"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values
('99990000-0000-4000-8000-000000000010','M2 Maintenance Test Org','99990000-0000-4000-8000-000000000001'),
('99990000-0000-4000-8000-000000000020','M2 Fuel Foreign Org','99990000-0000-4000-8000-000000000001');

insert into public.fleet_vehicles(id,organization_id,registration_number,vehicle_type,ownership_type)
values
('99990000-0000-4000-8000-000000000101','99990000-0000-4000-8000-000000000010','M2-MNT-01','car','owned'),
('99990000-0000-4000-8000-000000000102','99990000-0000-4000-8000-000000000020','M2-FUEL-02','van','owned');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);

insert into public.fleet_maintenance_orders(
  id,organization_id,vehicle_id,order_type,title,status,cost_amount,
  odometer_reading,next_service_odometer,next_service_date,created_by
) values (
  '99990000-0000-4000-8000-000000000201',
  '99990000-0000-4000-8000-000000000010',
  '99990000-0000-4000-8000-000000000101',
  'preventive','Mudança de óleo','planned',3500,12000,15000,
  current_date + 90,'99990000-0000-4000-8000-000000000001'
);

-- Editing the details of an open order must be allowed without
-- forcing an artificial status transition.
update public.fleet_maintenance_orders
set title='Mudança de óleo e filtros', description='Revisão preventiva'
where id='99990000-0000-4000-8000-000000000201';

do $timestamp_guard$
declare v_rejected boolean := false;
begin
  begin
    update public.fleet_maintenance_orders
    set opened_at=now()+interval '2 days'
    where id='99990000-0000-4000-8000-000000000201';
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Maintenance opening timestamp was manually changed';
  end if;
end
$timestamp_guard$;

update public.fleet_maintenance_orders
set status='in_progress'
where id='99990000-0000-4000-8000-000000000201';

update public.fleet_maintenance_orders
set supplier_name='Oficina de teste'
where id='99990000-0000-4000-8000-000000000201';

update public.fleet_maintenance_orders
set status='completed'
where id='99990000-0000-4000-8000-000000000201';

do $m2$
declare v_rejected boolean := false;
begin
  if not exists (
    select 1 from public.fleet_maintenance_orders
    where id='99990000-0000-4000-8000-000000000201'
      and status='completed' and completed_at is not null and updated_at is not null
  ) then
    raise exception 'Maintenance completion timestamp or status was not persisted';
  end if;

  begin
    update public.fleet_maintenance_orders set status='cancelled'
    where id='99990000-0000-4000-8000-000000000201';
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Closed maintenance order was changed'; end if;
end $m2$;

insert into public.fleet_fuel_records(
  id,organization_id,vehicle_id,filled_at,odometer_reading,fuel_type,
  litres,unit_price,station_name,is_full_tank,created_by
) values (
  '99990000-0000-4000-8000-000000000301',
  '99990000-0000-4000-8000-000000000010',
  '99990000-0000-4000-8000-000000000101',
  now()-interval '7 days',10000,'diesel',40,75,'Posto de teste',true,
  '99990000-0000-4000-8000-000000000001'
);

insert into public.fleet_fuel_records(
  id,organization_id,vehicle_id,filled_at,odometer_reading,fuel_type,
  litres,unit_price,station_name,is_full_tank,created_by
) values (
  '99990000-0000-4000-8000-000000000302',
  '99990000-0000-4000-8000-000000000010',
  '99990000-0000-4000-8000-000000000101',
  now(),10400,'diesel',40,75,'Posto de teste',true,
  '99990000-0000-4000-8000-000000000001'
);

do $m2$
declare v_rejected boolean := false;
begin
  if not exists (
    select 1 from public.fleet_fuel_records
    where id='99990000-0000-4000-8000-000000000302'
      and total_amount=3000
  ) then
    raise exception 'Fuel total was not calculated as expected';
  end if;

  begin
    insert into public.fleet_fuel_records(
      organization_id,vehicle_id,odometer_reading,fuel_type,litres,unit_price
    ) values (
      '99990000-0000-4000-8000-000000000010',
      '99990000-0000-4000-8000-000000000101',
      10300,'diesel',20,75
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Fuel odometer regression was accepted'; end if;

  v_rejected := false;
  begin
    insert into public.fleet_fuel_records(
      organization_id,vehicle_id,odometer_reading,fuel_type,litres,unit_price
    ) values (
      '99990000-0000-4000-8000-000000000010',
      '99990000-0000-4000-8000-000000000102',
      100,'diesel',20,75
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Cross-organization fuel vehicle was accepted'; end if;

  v_rejected := false;
  begin
    update public.fleet_fuel_records set notes='alterado'
    where id='99990000-0000-4000-8000-000000000302';
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Immutable fuel record was changed'; end if;
end $m2$;

rollback;
