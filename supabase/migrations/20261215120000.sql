-- Private, workspace-scoped storage and metadata for uploaded incoming e-invoices.
-- Uploads never create expenses; conversion is a separate, explicit user action.
begin;

do $$
begin
  if to_regclass('public.companies') is null then
    raise exception 'Incoming e-invoice storage requires public.companies';
  end if;
end;
$$;

create table public.incoming_einvoice_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  original_filename text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'application/xml', 'text/xml')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 15728640),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null unique,
  syntax text check (syntax is null or syntax in ('ubl-invoice', 'ubl-creditnote', 'cii')),
  profile_id text,
  profile_specification_id text,
  processing_status text not null check (processing_status in ('valid', 'invalid', 'duplicate')),
  invoice_data jsonb not null default '{}'::jsonb check (jsonb_typeof(invoice_data) = 'object'),
  validation_report jsonb not null default '{}'::jsonb check (jsonb_typeof(validation_report) = 'object'),
  duplicate_of uuid,
  created_at timestamptz not null default now(),
  constraint incoming_einvoice_documents_company_id_id_unique unique (company_id, id),
  constraint incoming_einvoice_documents_duplicate_workspace_fk
    foreign key (company_id, duplicate_of)
    references public.incoming_einvoice_documents(company_id, id) on delete restrict,
  constraint incoming_einvoice_documents_duplicate_consistency
    check ((processing_status = 'duplicate') = (duplicate_of is not null))
);

create index incoming_einvoice_documents_company_created_idx
  on public.incoming_einvoice_documents(company_id, created_at desc);
create index incoming_einvoice_documents_company_hash_idx
  on public.incoming_einvoice_documents(company_id, sha256);
create index incoming_einvoice_documents_company_invoice_idx
  on public.incoming_einvoice_documents(company_id, (invoice_data #>> '{summary,number}'));

alter table public.incoming_einvoice_documents enable row level security;
revoke all on public.incoming_einvoice_documents from anon, authenticated;
grant select on public.incoming_einvoice_documents to authenticated;

create policy incoming_einvoice_documents_owner_read
  on public.incoming_einvoice_documents for select to authenticated
  using (exists (
    select 1 from public.companies c
    where c.id = incoming_einvoice_documents.company_id and c.owner_id = auth.uid()
  ));

do $$
declare
  existing_bucket storage.buckets%rowtype;
  expected_types text[] := array['application/pdf', 'application/xml', 'text/xml'];
begin
  select * into existing_bucket from storage.buckets where id = 'incoming-e-invoices';
  if not found then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('incoming-e-invoices', 'incoming-e-invoices', false, 15728640, expected_types);
  elsif existing_bucket.name is distinct from 'incoming-e-invoices'
    or existing_bucket.public is distinct from false
    or existing_bucket.file_size_limit is distinct from 15728640
    or existing_bucket.allowed_mime_types is null
    or not (existing_bucket.allowed_mime_types @> expected_types and expected_types @> existing_bucket.allowed_mime_types) then
    raise exception 'incoming-e-invoices storage bucket exists with incompatible settings; inspect schema drift';
  end if;
end;
$$;

comment on table public.incoming_einvoice_documents is
  'Private source records and validation snapshots for explicitly reviewed incoming electronic invoices. Upload does not create an expense.';

commit;
