-- M2 fleet operations and financial attribution smoke test.
-- Prerequisites: M1 migrations through 20261208001200 and M2 migration 20261208001300.
-- Run only on a disposable development database; every change is rolled back.

begin;

insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
('77777777-7777-4777-8777-777777777777','authenticated','authenticated',
 'm2-fleet-test@meuruca.invalid','{"provider":"email","providers":["email"]}'::jsonb,
 '{"full_name":"M2 Fleet Test"}'::jsonb,now(),now());

insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('88888888-8888-4888-8888-888888888888','authenticated','authenticated',
        'm2-fleet-driver@meuruca.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"M2 Fleet Driver"}'::jsonb,now(),now());

insert into auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('66666666-6666-4666-8666-666666666666','authenticated','authenticated',
        'm2-fleet-foreign-owner@meuruca.invalid',
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"M2 Foreign Tenant Owner"}'::jsonb,now(),now());

insert into public.organizations(id,name,owner_user_id)
values
('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','M2 Fleet Test Org','77777777-7777-4777-8777-777777777777'),
('dededede-dede-4ede-8ede-dededededede','M2 Fleet Foreign Org','66666666-6666-4666-8666-666666666666');

insert into public.fleet_vehicles(
  id,organization_id,registration_number,make,model,vehicle_type,ownership_type
) values
('cdcd0000-0001-4000-8000-000000000001','cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
 'AAA-123-MZ','Toyota','Corolla','car','owned'),
('cdcd0000-0001-4000-8000-000000000002','cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
 'AAC-234-MZ','Nissan','March','car','owned'),
('ded00000-0001-4000-8000-000000000001','dededede-dede-4ede-8ede-dededededede',
 'BBB-456-MZ','Honda','Fit','car','owned');

insert into public.fleet_drivers(
  id,organization_id,full_name,phone,licence_number
) values
('cdcd0000-0002-4000-8000-000000000001','cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
 'Motorista de Teste','258841234567','MZ-DRV-001');

insert into public.fleet_vehicle_assignments(
  organization_id,vehicle_id,driver_id,started_at,status
) values (
  'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
  'cdcd0000-0001-4000-8000-000000000001',
  'cdcd0000-0002-4000-8000-000000000001',
  now(),'active'
);

-- A driver login must be an active driver membership, not an arbitrary auth user.
do $m2$
declare v_rejected boolean := false;
begin
  begin
    insert into public.fleet_drivers(organization_id,user_id,full_name)
    values ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
            '88888888-8888-4888-8888-888888888888','Motorista sem membership');
  exception when others then v_rejected := true;
  end;
  if not v_rejected then raise exception 'Unapproved driver account was linked'; end if;
end $m2$;

insert into public.organization_memberships(organization_id,user_id,role,is_active)
values ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
        '88888888-8888-4888-8888-888888888888','driver',true);

insert into public.fleet_drivers(id,organization_id,user_id,full_name)
values ('cdcd0000-0002-4000-8000-000000000002',
        'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
        '88888888-8888-4888-8888-888888888888','Segundo Motorista');

insert into public.fleet_vehicle_assignments(
  organization_id,vehicle_id,driver_id,started_at,status
) values (
  'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
  'cdcd0000-0001-4000-8000-000000000002',
  'cdcd0000-0002-4000-8000-000000000002',
  now(),'active'
);

-- Assignment closure is a one-way, auditable history transition.
do $assignment$
declare
  v_assignment_id uuid;
  v_rejected boolean := false;
begin
  insert into public.fleet_vehicles(
    id,organization_id,registration_number,vehicle_type,ownership_type
  ) values (
    'cdcd0000-0001-4000-8000-000000000099',
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'M2-TEMP-99','car','owned'
  );
  insert into public.fleet_drivers(
    id,organization_id,full_name
  ) values (
    'cdcd0000-0002-4000-8000-000000000099',
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'Motorista temporário de teste'
  );
  insert into public.fleet_vehicle_assignments(
    organization_id,vehicle_id,driver_id,started_at,status
  ) values (
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'cdcd0000-0001-4000-8000-000000000099',
    'cdcd0000-0002-4000-8000-000000000099',
    now(),'active'
  ) returning id into v_assignment_id;

  update public.fleet_vehicle_assignments
  set status='closed',ended_at=now()
  where id=v_assignment_id;

  begin
    update public.fleet_vehicle_assignments
    set status='active',ended_at=null
    where id=v_assignment_id;
  exception when others then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Closed assignment was reactivated';
  end if;

  delete from public.fleet_vehicle_assignments where id=v_assignment_id;
  delete from public.fleet_drivers where id='cdcd0000-0002-4000-8000-000000000099';
  delete from public.fleet_vehicles where id='cdcd0000-0001-4000-8000-000000000099';
end
$assignment$;

-- Activity lifecycle: valid transitions receive timestamps and closed rows cannot be rewritten.
insert into public.fleet_activities(
  id,organization_id,vehicle_id,driver_id,activity_type,status,origin_label
) values (
  'cdcd0000-0003-4000-8000-000000000002',
  'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
  'cdcd0000-0001-4000-8000-000000000001',
  'cdcd0000-0002-4000-8000-000000000001',
  'trip','planned','Parque'
);

update public.fleet_activities
set status='in_progress'
where id='cdcd0000-0003-4000-8000-000000000002';

update public.fleet_activities
set status='completed',odometer_start=12000,odometer_end=12025
where id='cdcd0000-0003-4000-8000-000000000002';

do $activity_lifecycle$
declare v_rejected boolean := false;
begin
  if not exists (
    select 1 from public.fleet_activities
    where id='cdcd0000-0003-4000-8000-000000000002'
      and status='completed' and started_at is not null and completed_at is not null
  ) then
    raise exception 'Activity transition timestamps were not persisted';
  end if;

  begin
    update public.fleet_activities
    set status='cancelled'
    where id='cdcd0000-0003-4000-8000-000000000002';
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Completed activity was modified';
  end if;
end
$activity_lifecycle$;

insert into public.fleet_activities(
  id,organization_id,vehicle_id,driver_id,activity_type,status,
  started_at,completed_at,origin_label,destination_label,odometer_start
) values (
  'cdcd0000-0003-4000-8000-000000000001',
  'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
  'cdcd0000-0001-4000-8000-000000000001',
  'cdcd0000-0002-4000-8000-000000000001',
  'trip','completed',now(),now(),'Baixa','Matola',12000
);

insert into public.ledger_accounts(id,scope,organization_id,code,name,account_type)
values
('cdcd0000-0004-4000-8000-000000000001','organization','cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','1101','M-Pesa a receber','asset'),
('cdcd0000-0004-4000-8000-000000000002','organization','cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','4101','Receitas de viagens','income');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);

-- Test-only plan/subscription fixture to exercise the fleet RLS subscription gate.
insert into public.subscription_plans(id,code,name,monthly_price,max_vehicles)
values ('cdcd0000-0005-4000-8000-000000000001','m2-test-plan','Plano de teste M2',0,10);
insert into public.subscriptions(
  organization_id,plan_id,status,current_period_start,current_period_end
) values (
  'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
  'cdcd0000-0005-4000-8000-000000000001','active',now()-interval '1 day',now()+interval '30 days'
);

insert into public.payment_account_mappings(
  organization_id,purpose_code,direction,debit_account_id,credit_account_id
) values (
  'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','trip_income','collection',
  'cdcd0000-0004-4000-8000-000000000001',
  'cdcd0000-0004-4000-8000-000000000002'
);

do $$
declare
  v_payment record;
  v_event record;
  v_posting record;
  v_attribution_id uuid;
  v_manual_id uuid;
  v_reversal record;
  v_rejected boolean := false;
begin
  -- C2B collection becomes a confirmed ledger posting, then a fleet income.
  select * into v_payment
  from public.create_payment_request(
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'mpesa','collection',650,'M2-FLEET-TRIP-001','m2-fleet-trip-key',
    null,'77777777-7777-4777-8777-777777777777','258841234567'
  );

  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m2-fleet-trip-pending','M2-FLEET-TRIP-001',
    'SIM-M2-FLEET-TRIP','pending',650,'EXT-M2-FLEET-TRIP',null
  );

  if v_event.payment_status <> 'pending' then
    raise exception 'Fleet trip payment did not enter pending';
  end if;

  select * into v_event
  from public.apply_payment_provider_event(
    'mpesa','evt-m2-fleet-trip-success','M2-FLEET-TRIP-001',
    'SIM-M2-FLEET-TRIP','succeeded',650,'EXT-M2-FLEET-TRIP',null
  );

  select * into v_posting
  from public.post_confirmed_payment_by_purpose(
    v_payment.payment_transaction_id,'trip_income','Receita de viagem - teste M2'
  );

  insert into public.fleet_financial_attributions(
    organization_id,record_type,purpose_code,source_type,payment_transaction_id,
    vehicle_id,driver_id,activity_id,amount,description,created_by
  ) values (
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','income','trip_income','payment',
    v_payment.payment_transaction_id,
    'cdcd0000-0001-4000-8000-000000000001',
    'cdcd0000-0002-4000-8000-000000000001',
    'cdcd0000-0003-4000-8000-000000000001',
    650,'Receita da actividade de viagem',
    '77777777-7777-4777-8777-777777777777'
  ) returning id into v_attribution_id;

  -- Manual bank-transfer income is recorded operationally, without
  -- pretending it has generated an accounting ledger posting.
  insert into public.fleet_financial_attributions(
    organization_id,record_type,purpose_code,source_type,
    vehicle_id,amount,description,created_by
  ) values (
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','income','other_income','bank_transfer',
    'cdcd0000-0001-4000-8000-000000000001',250,'Receita manual por transferência',
    '77777777-7777-4777-8777-777777777777'
  );

  -- Cross-tenant vehicle attribution must fail.
  v_rejected := false;
  begin
    insert into public.fleet_financial_attributions(
      organization_id,record_type,purpose_code,source_type,
      vehicle_id,amount,description
    ) values (
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','expense','fuel_expense','cash',
      'ded00000-0001-4000-8000-000000000001',100,'Combustível de outra organização'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Cross-tenant vehicle attribution was accepted';
  end if;

  -- Payment attribution requires a matching ledger posting and amount.
  v_rejected := false;
  begin
    insert into public.fleet_financial_attributions(
      organization_id,record_type,purpose_code,source_type,payment_transaction_id,
      vehicle_id,amount,description
    ) values (
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','income','trip_income','payment',
      v_payment.payment_transaction_id,
      'cdcd0000-0001-4000-8000-000000000001',
      651,'Valor divergente do pagamento'
    );
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Mismatched payment amount was accepted';
  end if;

  -- A payment-linked attribution cannot be manually voided; it requires a
  -- compensating payment reversal workflow, which is deliberately separate.
  v_rejected := false;
  begin
    update public.fleet_financial_attributions
    set status='voided',voided_at=now(),
        voided_by='77777777-7777-4777-8777-777777777777',
        void_reason='Tentativa de anulação sem estorno'
    where id=v_attribution_id;
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Payment-linked attribution was manually voided without a reversal';
  end if;

  -- A provider-confirmed reversal after attribution must be reflected by the
  -- live payment state consumed by the application reports. The original
  -- attribution remains immutable as an audit record.
  select * into v_reversal
  from public.apply_payment_provider_event(
    'mpesa','evt-m2-fleet-trip-reversed','M2-FLEET-TRIP-001',
    'SIM-M2-FLEET-TRIP','reversed',650,'EXT-M2-FLEET-TRIP',null
  );
  if v_reversal.payment_status <> 'reversed' then
    raise exception 'Provider reversal did not update the payment state';
  end if;
  if not exists (
    select 1 from public.payment_ledger_reversals r
    where r.payment_transaction_id = v_payment.payment_transaction_id
  ) then
    raise exception 'Provider reversal did not create a compensating ledger journal';
  end if;
  if not exists (
    select 1 from public.fleet_financial_attributions a
    where a.id = v_attribution_id and a.status = 'confirmed'
      and a.payment_transaction_id = v_payment.payment_transaction_id
      and a.amount = 650
  ) then
    raise exception 'Original payment attribution was mutated or lost after reversal';
  end if;

  insert into public.fleet_financial_attributions(
    organization_id,record_type,purpose_code,source_type,vehicle_id,amount,description,created_by
  ) values (
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','expense','fuel_expense','cash',
    'cdcd0000-0001-4000-8000-000000000001',100,'Combustível pago em dinheiro',
    '77777777-7777-4777-8777-777777777777'
  ) returning id into v_manual_id;

  -- Manual financial attribution cannot be deleted; it must be voided with a reason.
  v_rejected := false;
  begin
    delete from public.fleet_financial_attributions where id = v_manual_id;
  exception when others then v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Financial attribution was deleted instead of audited voiding';
  end if;

  update public.fleet_financial_attributions
  set status='voided',voided_at=now(),
      voided_by='77777777-7777-4777-8777-777777777777',
      void_reason='Correcção de registo manual no teste'
  where id=v_manual_id;
end $$;

-- Active subscription grants the organization owner access to fleet rows.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $gate$
declare v_count integer;
begin
  select count(*) into v_count
  from public.fleet_vehicles
  where organization_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  if v_count <> 2 then
    raise exception 'Active subscription should expose the two tenant vehicles; got %',v_count;
  end if;

  -- A tenant-wide query must silently exclude another organization's rows,
  -- including when that foreign organization has no active subscription.
  select count(*) into v_count from public.fleet_vehicles;
  if v_count <> 2 then
    raise exception 'RLS must hide foreign-organization vehicles without raising; visible rows: %',v_count;
  end if;
end
$gate$;

-- Drivers see only their own profile and currently assigned vehicle; they
-- cannot manage fleet records or view organization financial attributions.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $driver$
declare
  v_vehicles integer;
  v_drivers integer;
  v_assignments integer;
  v_financial integer;
  v_write_rejected boolean := false;
begin
  select count(*) into v_vehicles from public.fleet_vehicles;
  select count(*) into v_drivers from public.fleet_drivers;
  select count(*) into v_assignments from public.fleet_vehicle_assignments;
  select count(*) into v_financial from public.fleet_financial_attributions;
  if v_vehicles <> 1 or v_drivers <> 1 or v_assignments <> 1 then
    raise exception 'Driver scope mismatch: vehicles %, drivers %, assignments %',
      v_vehicles,v_drivers,v_assignments;
  end if;
  if v_financial <> 0 then
    raise exception 'Driver must not read financial attributions; got %',v_financial;
  end if;
  begin
    insert into public.fleet_vehicles(
      organization_id,registration_number,vehicle_type,ownership_type
    ) values (
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','DRIVER-WRITE-001','car','owned'
    );
  exception when insufficient_privilege then
    v_write_rejected := true;
  end;
  if not v_write_rejected then
    raise exception 'Driver must not create fleet vehicles';
  end if;
end
$driver$;

-- A suspended subscription blocks fleet access but leaves billing available.
reset role;
set local role service_role;
update public.subscriptions set status='suspended'
where organization_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
reset role;
set local role authenticated;

do $gate$
declare
  v_count integer;
  v_billing jsonb;
  v_rejected boolean := false;
begin
  select count(*) into v_count
  from public.fleet_vehicles
  where organization_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  if v_count <> 0 then
    raise exception 'Suspended subscription must hide fleet rows; got %',v_count;
  end if;

  select public.check_subscription_access(
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','billing'
  ) into v_billing;
  if v_billing->>'allowed' <> 'true' then
    raise exception 'Billing access must remain available after suspension';
  end if;

  begin
    insert into public.fleet_vehicles(
      organization_id,registration_number,vehicle_type,ownership_type
    ) values (
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','SUSP-001-MZ','car','owned'
    );
  exception when insufficient_privilege then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Suspended subscription must block fleet writes';
  end if;
end
$gate$;

rollback;
