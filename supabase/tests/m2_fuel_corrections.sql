-- M2 fuel correction tests. Disposable database only; all changes roll back.
-- Prerequisites: M1 through 20261208001200 and M2 migrations 01300-01800.

begin;
insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99980000-0000-4000-8000-000000000001','authenticated','authenticated',
'm2-fuel-correction-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
'{"full_name":"M2 Fuel Correction Test"}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values ('99980000-0000-4000-8000-000000000010','M2 Fuel Correction Org','99980000-0000-4000-8000-000000000001');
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
insert into public.fleet_fuel_record_corrections(
 organization_id,fuel_record_id,corrected_filled_at,corrected_odometer_reading,
 corrected_fuel_type,corrected_litres,corrected_unit_price,corrected_station_name,
 corrected_is_full_tank,corrected_receipt_reference,corrected_notes,is_voided,reason,corrected_by
) values (
 '99980000-0000-4000-8000-000000000010',
 '99980000-0000-4000-8000-000000000201',
 '2026-12-01T08:00:00Z',12000,'diesel',35,75,'Posto A',true,'REC-001',
 'Quantidade corrigida',false,'Recibo conferido: quantidade incorrecta',
 '99980000-0000-4000-8000-000000000001'
);
do $assert$
begin
 if not exists (
   select 1 from public.fleet_fuel_records_effective
   where id='99980000-0000-4000-8000-000000000201'
     and litres=35 and unit_price=75 and total_amount=2625
     and not is_voided and correction_reason is not null
 ) then raise exception 'Effective fuel view did not apply correction exactly once'; end if;
 if (select count(*) from public.fleet_fuel_records_effective
     where organization_id='99980000-0000-4000-8000-000000000010') <> 1 then
   raise exception 'Fuel correction duplicated the original record';
 end if;
end
$assert$;
insert into public.fleet_fuel_record_corrections(
 organization_id,fuel_record_id,corrected_filled_at,corrected_odometer_reading,
 corrected_fuel_type,corrected_litres,corrected_unit_price,corrected_station_name,
 corrected_is_full_tank,corrected_receipt_reference,corrected_notes,is_voided,reason,corrected_by
) values (
 '99980000-0000-4000-8000-000000000010',
 '99980000-0000-4000-8000-000000000201',
 '2026-12-01T08:00:00Z',12000,'diesel',35,75,'Posto A',true,'REC-001',
 'Registo anulado',true,'Registo duplicado confirmado',
 '99980000-0000-4000-8000-000000000001'
);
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
