-- Immutable private artifacts generated from issued invoice snapshots.
begin;

do $$
begin
  if to_regclass('public.invoices') is null then
    raise exception 'Invoice artifact storage requires public.invoices';
  end if;
  if not exists (
    select 1 from pg_index i
    join pg_class idx on idx.oid = i.indexrelid
    where i.indrelid = 'public.invoices'::regclass
      and idx.relname = 'invoices_company_id_id_unique'
      and i.indisunique and i.indisvalid
  ) then
    raise exception 'Invoice artifact storage requires invoices_company_id_id_unique';
  end if;
end;
$$;

create table public.issued_invoice_artifacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  invoice_id uuid not null,
  format text not null check (format = 'xrechnung-ubl'),
  syntax text not null check (syntax = 'UBL-2.1'),
  specification_version text not null,
  validation_rules_version jsonb not null check (jsonb_typeof(validation_rules_version) = 'object'),
  validation_report jsonb not null check (jsonb_typeof(validation_report) = 'object'),
  source_snapshot_sha256 text not null check (source_snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  artifact_sha256 text not null check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint not null check (size_bytes > 0),
  storage_path text not null unique,
  created_at timestamptz not null default now(),
  constraint issued_invoice_artifacts_company_id_id_unique unique (company_id, id),
  constraint issued_invoice_artifacts_invoice_format_unique unique (company_id, invoice_id, format),
  constraint issued_invoice_artifacts_invoice_workspace_fk
    foreign key (company_id, invoice_id)
    references public.invoices(company_id, id) on delete restrict
);

create index issued_invoice_artifacts_invoice_idx
  on public.issued_invoice_artifacts(company_id, invoice_id, created_at desc);

alter table public.issued_invoice_artifacts enable row level security;
revoke all on public.issued_invoice_artifacts from anon, authenticated;
grant select on public.issued_invoice_artifacts to authenticated;
create policy issued_invoice_artifacts_owner_read
  on public.issued_invoice_artifacts for select to authenticated
  using (exists (
    select 1 from public.companies c
    where c.id = issued_invoice_artifacts.company_id and c.owner_id = auth.uid()
  ));

create function public.reject_issued_invoice_artifact_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Issued invoice artifacts are immutable';
end;
$$;
revoke all on function public.reject_issued_invoice_artifact_mutation() from public, anon, authenticated;
create trigger issued_invoice_artifacts_immutable
  before update or delete on public.issued_invoice_artifacts
  for each row execute function public.reject_issued_invoice_artifact_mutation();

do $$
declare
  existing_bucket storage.buckets%rowtype;
  expected_types text[] := array['application/xml'];
begin
  select * into existing_bucket from storage.buckets where id = 'issued-invoice-artifacts';
  if not found then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('issued-invoice-artifacts', 'issued-invoice-artifacts', false, 5242880, expected_types);
  elsif existing_bucket.name is distinct from 'issued-invoice-artifacts'
    or existing_bucket.public is distinct from false
    or existing_bucket.file_size_limit is distinct from 5242880
    or existing_bucket.allowed_mime_types is null
    or not (existing_bucket.allowed_mime_types @> expected_types and expected_types @> existing_bucket.allowed_mime_types) then
    raise exception 'issued-invoice-artifacts bucket exists with incompatible settings; inspect schema drift';
  end if;
end;
$$;

comment on table public.issued_invoice_artifacts is
  'Immutable private electronic invoice artifacts generated from issued document snapshots; no direct client writes.';

commit;
