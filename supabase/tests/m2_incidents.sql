-- M2 incident register smoke test. Run only on a disposable development database.
-- Requires M1 migrations through 20261208001200 and M2 migrations 20261208001300 and 20261208001500.
begin;
insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('99990000-0000-4000-8000-000000000001','authenticated','authenticated',
 'm2-incident-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
 '{"full_name":"M2 Incident Test"}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values ('99990000-0000-4000-8000-000000000010','M2 Incident Test Org','99990000-0000-4000-8000-000000000001'),
       ('99990000-0000-4000-8000-000000000020','M2 Incident Foreign Org','99990000-0000-4000-8000-000000000001');
insert into public.fleet_vehicles(id,organization_id,registration_number,vehicle_type,ownership_type)
values ('99990000-0000-4000-8000-000000000101','99990000-0000-4000-8000-000000000010','M2-INC-01','car','owned'),
       ('99990000-0000-4000-8000-000000000102','99990000-0000-4000-8000-000000000020','M2-INC-02','van','owned');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.fleet_incidents(
 id,organization_id,vehicle_id,incident_type,severity,status,occurred_at,location_label,
 description,reported_by
) values (
 '99990000-0000-4000-8000-000000000201','99990000-0000-4000-8000-000000000010',
 '99990000-0000-4000-8000-000000000101','breakdown','high','reported',now(),
 'Matola','A viatura apresentou falha no sistema de travagem.',
 '99990000-0000-4000-8000-000000000001'
);
update public.fleet_incidents set status='investigating'
where id='99990000-0000-4000-8000-000000000201';
update public.fleet_incidents set status='resolved',resolution_notes='Sistema reparado e testado.'
where id='99990000-0000-4000-8000-000000000201';
do $m2$
declare rejected boolean := false;
begin
 if not exists(select 1 from public.fleet_incidents where id='99990000-0000-4000-8000-000000000201'
   and status='resolved' and resolved_at is not null) then
   raise exception 'Incident resolution timestamp/status was not persisted';
 end if;
 begin
   update public.fleet_incidents set status='closed',resolution_notes=null
   where id='99990000-0000-4000-8000-000000000201';
 exception when others then rejected := true;
 end;
 if not rejected then raise exception 'Incident was closed without resolution notes'; end if;

 -- A resolved incident may be closed, but its report and resolution stay fixed.
 update public.fleet_incidents set status='closed'
 where id='99990000-0000-4000-8000-000000000201';

 rejected := false;
 begin
   update public.fleet_incidents set description='Descrição alterada depois do fecho'
   where id='99990000-0000-4000-8000-000000000201';
 exception when others then rejected := true;
 end;
 if not rejected then raise exception 'Closed incident details were modified'; end if;

 rejected := false;
 begin
   update public.fleet_incidents set status='resolved'
   where id='99990000-0000-4000-8000-000000000201';
 exception when others then rejected := true;
 end;
 if not rejected then raise exception 'Closed incident was reopened'; end if;

 rejected := false;
 begin
   insert into public.fleet_incidents(organization_id,vehicle_id,incident_type,severity,occurred_at,description,reported_by)
   values ('99990000-0000-4000-8000-000000000010','99990000-0000-4000-8000-000000000102',
     'accident','critical',now(),'Teste de referência cruzada',
     '99990000-0000-4000-8000-000000000001');
 exception when others then rejected := true;
 end;
 if not rejected then raise exception 'Cross-organization vehicle was accepted'; end if;
end $m2$;
rollback;
