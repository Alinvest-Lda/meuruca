-- Fleet document metadata and tenant-isolation tests. Disposable database only.
begin;
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('a2200000-0000-4000-8000-000000000001','authenticated','authenticated','docs-owner@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{}'::jsonb,now(),now()),
 ('a2200000-0000-4000-8000-000000000002','authenticated','authenticated','docs-outsider@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,'{}'::jsonb,now(),now());
insert into public.organizations(id,name,owner_user_id)
values
 ('a2200000-0000-4000-8000-000000000010','Documents Test','a2200000-0000-4000-8000-000000000001'),
 ('a2200000-0000-4000-8000-000000000011','Documents Other','a2200000-0000-4000-8000-000000000002');
insert into public.organization_memberships(organization_id,user_id,role,is_active)
values
 ('a2200000-0000-4000-8000-000000000010','a2200000-0000-4000-8000-000000000001','owner',true),
 ('a2200000-0000-4000-8000-000000000011','a2200000-0000-4000-8000-000000000002','owner',true);
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
insert into public.subscription_plans(id,code,name,monthly_price,max_vehicles)
values ('a2200000-0000-4000-8000-000000000020','docs-test','Docs Test',0,10);
insert into public.subscriptions(organization_id,plan_id,status,current_period_start,current_period_end)
values ('a2200000-0000-4000-8000-000000000010','a2200000-0000-4000-8000-000000000020','active',now()-interval '1 day',now()+interval '30 days');
insert into public.fleet_vehicles(id,organization_id,registration_number,vehicle_type,ownership_type)
values
 ('a2200000-0000-4000-8000-000000000030','a2200000-0000-4000-8000-000000000010','DOC-001','car','owned'),
 ('a2200000-0000-4000-8000-000000000031','a2200000-0000-4000-8000-000000000011','DOC-FOREIGN','car','owned');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','a2200000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
insert into public.fleet_documents(
 id,organization_id,entity_type,vehicle_id,document_type,storage_path,file_name,content_type,file_size_bytes
) values (
 'a2200000-0000-4000-8000-000000000040',
 'a2200000-0000-4000-8000-000000000010',
 'vehicle','a2200000-0000-4000-8000-000000000030','insurance',
 'a2200000-0000-4000-8000-000000000010/vehicle/a2200000-0000-4000-8000-000000000030/a2200000-0000-4000-8000-000000000040/insurance.pdf',
 'insurance.pdf','application/pdf',1024
);

do $docs$
declare v_rejected boolean := false;
begin
 begin
  insert into public.fleet_documents(
   organization_id,entity_type,vehicle_id,document_type,storage_path,file_name,content_type,file_size_bytes
  ) values (
   'a2200000-0000-4000-8000-000000000010','vehicle','a2200000-0000-4000-8000-000000000031','insurance',
   'a2200000-0000-4000-8000-000000000010/vehicle/a2200000-0000-4000-8000-000000000031/aaaaaaaa-0000-4000-8000-000000000001/insurance.pdf',
   'insurance.pdf','application/pdf',1024
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Cross-organization document entity was accepted'; end if;

 v_rejected := false;
 begin
  update public.fleet_documents set notes='tampered'
  where id='a2200000-0000-4000-8000-000000000040';
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Document metadata was mutable'; end if;

 v_rejected := false;
 begin
  insert into public.fleet_documents(
   organization_id,entity_type,vehicle_id,document_type,storage_path,file_name,content_type,file_size_bytes
  ) values (
   'a2200000-0000-4000-8000-000000000010','vehicle','a2200000-0000-4000-8000-000000000030','insurance',
   'a2200000-0000-4000-8000-000000000010/vehicle/a2200000-0000-4000-8000-000000000030/aaaaaaaa-0000-4000-8000-000000000002/insurance.exe',
   'insurance.exe','application/x-msdownload',1024
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Unsupported file type was accepted'; end if;
end $docs$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $outsider$
declare v_rejected boolean := false;
begin
 if (select count(*) from public.fleet_documents) <> 0 then
  raise exception 'Outsider can read another organization documents';
 end if;
 begin
  insert into public.fleet_documents(
   organization_id,entity_type,vehicle_id,document_type,storage_path,file_name,content_type,file_size_bytes
  ) values (
   'a2200000-0000-4000-8000-000000000010','vehicle','a2200000-0000-4000-8000-000000000030','insurance',
   'a2200000-0000-4000-8000-000000000010/vehicle/a2200000-0000-4000-8000-000000000030/aaaaaaaa-0000-4000-8000-000000000003/insurance.pdf',
   'insurance.pdf','application/pdf',1024
  );
 exception when others then v_rejected := true;
 end;
 if not v_rejected then raise exception 'Outsider inserted a document'; end if;
end $outsider$;
rollback;
