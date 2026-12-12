-- M2 fuel correction tests. Disposable database only; all changes roll back.
-- Prerequisites: M1 through 20261208001200 and M2 migrations 01300-01800.

begin;
insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99980000-0000-4000-8000-000000000001','authenticated','authenticated',
'm2-fuel-correction-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
'{"full_name":"M2 Fuel Correction Test"}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values ('99980000-0000-4000-8000-000000000010','M2 Fuel Correction Org','99980000-0000-4000-8000-000000000001');
insert into public.subscription_plans(id,code,name,monthly_price,max_vehicles,is_active,trial_days,is_default)
values ('99980000-0000-4000-8000-000000000020','m2-fuel-correction-test','M2 Fuel Correction Test',0,5,true,30,false)
on conflict (code) do nothing;
insert into public.subscriptions(organization_id,plan_id,status,current_period_start,current_period_end)
select '99980000-0000-4000-8000-000000000010',p.id,'active',now()-interval '1 day',now()+interval '30 days'
from public.subscription_plans p where p.code='m2-fuel-correction-test'
on conflict (organization_id) do update set
  plan_id=excluded.plan_id,status='active',
  current_period_start=excluded.current_period_start,
  current_period_end=excluded.current_period_end;
insert into public.fleet_vehicles(id,organization_id,registration_number,vehicle_type,ownership_type)
values ('99980000-0000-4000-8000-000000000101','99980000-0000-4000-8000-000000000010','M2-COR-01','car','owned');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.fleet_fuel_records(
 id,organization_id,vehicle_id,filled_at,odometer_reading,fuel_type,litres,unit_price,station_name,is_full_tank,receipt_reference,created_by
) values (
 '99980000-0000-4000-8000-000000000201',
 '99980000-0000-4000-8000-000000000010',
 '99980000-0000-4000-8000-000000000101',
 '2026-12-01T08:00:00Z',12000,'diesel',40,75,'Posto A',true,'REC-001',
 '99980000-0000-4000-8000-000000000001'
);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','99980000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select public.correct_fleet_fuel_record(
 '99980000-0000-4000-8000-000000000201',
 'Recibo conferido: quantidade incorrecta',
 '2026-12-01T08:00:00Z',12300,'diesel',35,75,'Posto A',true,'REC-001',
 'Quantidade corrigida',false
);
reset role;
set local role service_role;
do $duplicate_receipt$
declare v_rejected boolean := false;
begin
 begin
   insert into public.fleet_fuel_records(
     organization_id,vehicle_id,filled_at,odometer_reading,fuel_type,litres,unit_price,
     station_name,receipt_reference
   ) values (
     '99980000-0000-4000-8000-000000000010',
     '99980000-0000-4000-8000-000000000101',
     '2026-12-02T08:00:00Z',12400,'diesel',20,75,'Posto A','REC-001'
   );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Duplicate receipt reference was accepted'; end if;
end
$duplicate_receipt$;

do $odometer$
declare v_rejected boolean := false;
begin
 begin
   insert into public.fleet_fuel_records(
     organization_id,vehicle_id,filled_at,odometer_reading,fuel_type,litres,unit_price
   ) values (
     '99980000-0000-4000-8000-000000000010',
     '99980000-0000-4000-8000-000000000101',
     '2026-12-02T08:00:00Z',12200,'diesel',20,75
   );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then
   raise exception 'New fuel record ignored the corrected odometer reading';
 end if;
end
$odometer$;

do $immutable$
declare v_rejected boolean := false;
begin
 begin
   update public.fleet_fuel_record_corrections
   set reason='Tentativa de alteração'
   where fuel_record_id='99980000-0000-4000-8000-000000000201';
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Fuel correction history was mutable'; end if;

 v_rejected := false;
 begin
   delete from public.fleet_fuel_record_corrections
   where fuel_record_id='99980000-0000-4000-8000-000000000201';
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Fuel correction history could be deleted'; end if;
end
$immutable$;

do $assert$
begin
 if not exists (
   select 1 from public.fleet_fuel_records_effective
   where id='99980000-0000-4000-8000-000000000201'
     and odometer_reading=12300 and litres=35 and unit_price=75 and total_amount=2625
     and not is_voided and correction_reason is not null
 ) then raise exception 'Effective fuel view did not apply correction exactly once'; end if;
 if (select count(*) from public.fleet_fuel_records_effective
     where organization_id='99980000-0000-4000-8000-000000000010') <> 1 then
   raise exception 'Fuel correction duplicated the original record';
 end if;
end
$assert$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','99980000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select public.correct_fleet_fuel_record(
 '99980000-0000-4000-8000-000000000201',
 'Registo duplicado confirmado',
 '2026-12-01T08:00:00Z',12300,'diesel',35,75,'Posto A',true,'REC-001',
 'Registo anulado',true
);
reset role;
set local role service_role;

do $assert$
begin
 if not exists (
   select 1 from public.fleet_fuel_records_effective
   where id='99980000-0000-4000-8000-000000000201'
     and is_voided and total_amount=2625
 ) then raise exception 'Latest void correction was not reflected'; end if;
 if (select count(*) from public.fleet_fuel_records_effective
     where organization_id='99980000-0000-4000-8000-000000000010' and not is_voided) <> 0 then
   raise exception 'Voided fuel record is still counted as effective';
 end if;
end
$assert$;
rollback;
