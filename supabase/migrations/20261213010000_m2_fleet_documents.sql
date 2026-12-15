-- Private, tenant-scoped fleet documents. Files are immutable; replacements create a new row.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'fleet-documents',
  'fleet-documents',
  false,
  15728640,
  array['application/pdf','image/jpeg','image/png','image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table public.fleet_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  entity_type text not null check (entity_type in ('vehicle','driver')),
  vehicle_id uuid references public.fleet_vehicles(id) on delete restrict,
  driver_id uuid references public.fleet_drivers(id) on delete restrict,
  document_type text not null check (document_type in (
    'registration','insurance','inspection','licence_tax','vehicle_photo',
    'maintenance_invoice','fuel_receipt','incident_evidence',
    'driving_licence','employment_contract','training_certificate','other'
  )),
  document_number text,
  issued_on date,
  expires_on date,
  storage_path text not null unique,
  file_name text not null check (length(trim(file_name)) between 1 and 180),
  content_type text not null check (content_type in ('application/pdf','image/jpeg','image/png','image/webp')),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 15728640),
  notes text check (notes is null or length(notes) <= 1000),
  replaces_document_id uuid references public.fleet_documents(id) on delete restrict,
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  uploaded_at timestamptz not null default now(),
  upload_status text not null default 'pending' check (upload_status in ('pending','available')),
  check (
    (entity_type = 'vehicle' and vehicle_id is not null and driver_id is null)
    or (entity_type = 'driver' and driver_id is not null and vehicle_id is null)
  ),
  check (
    (entity_type = 'vehicle' and document_type in (
      'registration','insurance','inspection','licence_tax','vehicle_photo',
      'maintenance_invoice','fuel_receipt','incident_evidence','other'
    ))
    or (entity_type = 'driver' and document_type in (
      'driving_licence','employment_contract','training_certificate','other'
    ))
  ),
  check (expires_on is null or issued_on is null or expires_on >= issued_on),
  check (storage_path = organization_id::text || '/' || entity_type || '/' ||
    coalesce(vehicle_id,driver_id)::text || '/' || id::text || '/' || file_name),
  check (replaces_document_id is null or replaces_document_id <> id)
);

create index fleet_documents_vehicle_idx
  on public.fleet_documents(organization_id,vehicle_id,document_type,uploaded_at desc)
  where vehicle_id is not null;
create index fleet_documents_driver_idx
  on public.fleet_documents(organization_id,driver_id,document_type,uploaded_at desc)
  where driver_id is not null;
create unique index fleet_documents_one_replacement_uq
  on public.fleet_documents(replaces_document_id)
  where replaces_document_id is not null;
create index fleet_documents_expiry_idx
  on public.fleet_documents(organization_id,expires_on)
  where expires_on is not null;

create or replace function private.validate_fleet_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_entity_type text;
  v_entity_id uuid;
  v_old public.fleet_documents%rowtype;
begin
  if new.uploaded_by is distinct from auth.uid() then
    raise exception 'Document uploader must match the authenticated user'
      using errcode = '42501';
  end if;

  if new.entity_type = 'vehicle' then
    select v.organization_id into v_org from public.fleet_vehicles v where v.id = new.vehicle_id;
    v_entity_id := new.vehicle_id;
  else
    select d.organization_id into v_org from public.fleet_drivers d where d.id = new.driver_id;
    v_entity_id := new.driver_id;
  end if;
  if v_org is null or v_org <> new.organization_id then
    raise exception 'Document entity does not belong to this organization'
      using errcode = '42501';
  end if;

  if new.replaces_document_id is not null then
    select * into v_old from public.fleet_documents d
    where d.id = new.replaces_document_id
    for update;
    if not found
      or v_old.organization_id <> new.organization_id
      or v_old.entity_type <> new.entity_type
      or coalesce(v_old.vehicle_id,v_old.driver_id) <> v_entity_id
      or v_old.document_type <> new.document_type then
      raise exception 'Replacement must refer to the same entity and document type'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.validate_fleet_document() from public,anon,authenticated;

create trigger fleet_document_validate
  before insert on public.fleet_documents
  for each row execute function private.validate_fleet_document();

-- Metadata and original files are retained. Correcting a document means uploading
-- a new version with replaces_document_id; clients cannot rewrite/delete history.
create or replace function public.prevent_fleet_document_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.upload_status = 'pending'
     and new.upload_status = 'available'
     and new.id is not distinct from old.id
     and new.organization_id is not distinct from old.organization_id
     and new.entity_type is not distinct from old.entity_type
     and new.vehicle_id is not distinct from old.vehicle_id
     and new.driver_id is not distinct from old.driver_id
     and new.document_type is not distinct from old.document_type
     and new.document_number is not distinct from old.document_number
     and new.issued_on is not distinct from old.issued_on
     and new.expires_on is not distinct from old.expires_on
     and new.storage_path is not distinct from old.storage_path
     and new.file_name is not distinct from old.file_name
     and new.content_type is not distinct from old.content_type
     and new.file_size_bytes is not distinct from old.file_size_bytes
     and new.notes is not distinct from old.notes
     and new.replaces_document_id is not distinct from old.replaces_document_id
     and new.uploaded_by is not distinct from old.uploaded_by
     and new.uploaded_at is not distinct from old.uploaded_at
     and exists (
       select 1 from storage.objects o
       where o.bucket_id = 'fleet-documents' and o.name = old.storage_path
     ) then
    return new;
  end if;
  raise exception 'Fleet document metadata is immutable; upload a replacement instead';
end;
$$;
revoke all on function public.prevent_fleet_document_mutation() from public,anon,authenticated;
create trigger fleet_documents_immutable
  before update or delete on public.fleet_documents
  for each row execute function public.prevent_fleet_document_mutation();

alter table public.fleet_documents enable row level security;
grant select, insert, update on public.fleet_documents to authenticated;
grant all on public.fleet_documents to service_role;

create policy fleet_documents_read on public.fleet_documents
  for select to authenticated
  using (
    private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[])
  );
create policy fleet_documents_insert on public.fleet_documents
  for insert to authenticated
  with check (
    private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[])
    and uploaded_by = auth.uid()
  );
create policy fleet_documents_finalize on public.fleet_documents
  for update to authenticated
  using (
    private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[])
    and upload_status = 'pending'
  )
  with check (
    private.has_fleet_app_access(organization_id)
    and private.has_org_role(organization_id,array['owner','admin','manager']::public.organization_role[])
    and upload_status = 'available'
  );

-- The object key must map to an existing metadata row. There is no public read,
-- and authenticated clients cannot overwrite or delete stored files.
create policy fleet_documents_storage_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'fleet-documents'
    and exists (
      select 1 from public.fleet_documents d
      where d.storage_path = storage.objects.name
        and d.organization_id::text = split_part(storage.objects.name,'/',1)
        and private.has_fleet_app_access(d.organization_id)
        and private.has_org_role(d.organization_id,array['owner','admin','manager']::public.organization_role[])
    )
  );
create policy fleet_documents_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'fleet-documents'
    and exists (
      select 1 from public.fleet_documents d
      where d.storage_path = storage.objects.name
        and d.uploaded_by = auth.uid()
        and d.organization_id::text = split_part(storage.objects.name,'/',1)
        and private.has_fleet_app_access(d.organization_id)
        and private.has_org_role(d.organization_id,array['owner','admin','manager']::public.organization_role[])
    )
    and coalesce((metadata->>'size')::bigint,0) between 1 and 15728640
    and metadata->>'mimetype' in ('application/pdf','image/jpeg','image/png','image/webp')
  );

create policy fleet_documents_storage_retry on storage.objects
  for update to authenticated
  using (
    bucket_id = 'fleet-documents'
    and exists (
      select 1 from public.fleet_documents d
      where d.storage_path = storage.objects.name
        and d.uploaded_by = auth.uid()
        and d.upload_status = 'pending'
        and private.has_fleet_app_access(d.organization_id)
        and private.has_org_role(d.organization_id,array['owner','admin','manager']::public.organization_role[])
    )
  )
  with check (
    bucket_id = 'fleet-documents'
    and exists (
      select 1 from public.fleet_documents d
      where d.storage_path = storage.objects.name
        and d.uploaded_by = auth.uid()
        and d.upload_status = 'pending'
        and private.has_fleet_app_access(d.organization_id)
        and private.has_org_role(d.organization_id,array['owner','admin','manager']::public.organization_role[])
    )
    and coalesce((metadata->>'size')::bigint,0) between 1 and 15728640
    and metadata->>'mimetype' in ('application/pdf','image/jpeg','image/png','image/webp')
  );
