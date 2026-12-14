-- Additive input fields for future EN 16931 invoice snapshots.
-- Does not backfill or rewrite existing invoice or invoice-item records.
begin;

do $$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.clients') is null
    or to_regclass('public.invoices') is null
    or to_regclass('public.invoice_items') is null then
    raise exception 'E-invoice migration requires the existing company, client, invoice and invoice-item tables';
  end if;
end;
$$;

alter table public.companies
  add column if not exists electronic_endpoint_scheme_id text,
  add column if not exists electronic_endpoint_id text;

alter table public.clients
  add column if not exists electronic_endpoint_scheme_id text,
  add column if not exists electronic_endpoint_id text,
  add column if not exists buyer_reference text;

alter table public.invoices
  add column if not exists invoice_type_code text,
  add column if not exists supply_date date,
  add column if not exists service_period_start date,
  add column if not exists service_period_end date,
  add column if not exists buyer_reference text,
  add column if not exists purchase_order_reference text,
  add column if not exists project_reference text,
  add column if not exists preceding_invoice_id uuid,
  add column if not exists allowances_charges jsonb,
  add column if not exists vat_breakdown jsonb;

alter table public.invoice_items
  add column if not exists unit_code text,
  add column if not exists vat_category_code text,
  add column if not exists tax_exemption_reason_code text,
  add column if not exists tax_exemption_reason text,
  add column if not exists allowances_charges jsonb;

do $$
declare
  expected record;
  actual_type text;
begin
  for expected in
    select * from (values
      ('companies', 'electronic_endpoint_scheme_id', 'text'),
      ('companies', 'electronic_endpoint_id', 'text'),
      ('clients', 'electronic_endpoint_scheme_id', 'text'),
      ('clients', 'electronic_endpoint_id', 'text'),
      ('clients', 'buyer_reference', 'text'),
      ('invoices', 'invoice_type_code', 'text'),
      ('invoices', 'supply_date', 'date'),
      ('invoices', 'service_period_start', 'date'),
      ('invoices', 'service_period_end', 'date'),
      ('invoices', 'buyer_reference', 'text'),
      ('invoices', 'purchase_order_reference', 'text'),
      ('invoices', 'project_reference', 'text'),
      ('invoices', 'preceding_invoice_id', 'uuid'),
      ('invoices', 'allowances_charges', 'jsonb'),
      ('invoices', 'vat_breakdown', 'jsonb'),
      ('invoice_items', 'unit_code', 'text'),
      ('invoice_items', 'vat_category_code', 'text'),
      ('invoice_items', 'tax_exemption_reason_code', 'text'),
      ('invoice_items', 'tax_exemption_reason', 'text'),
      ('invoice_items', 'allowances_charges', 'jsonb')
    ) as columns_to_check(table_name, column_name, data_type)
  loop
    select c.data_type into actual_type
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = expected.table_name
      and c.column_name = expected.column_name;

    if actual_type is distinct from expected.data_type then
      raise exception 'Unexpected type for public.%.%: expected %, found %',
        expected.table_name, expected.column_name, expected.data_type, coalesce(actual_type, 'missing');
    end if;
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass
      and conname = 'invoices_einvoice_service_period_order_check'
  ) then
    alter table public.invoices
      add constraint invoices_einvoice_service_period_order_check
      check (service_period_start is null or service_period_end is null or service_period_start <= service_period_end)
      not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass
      and conname = 'invoices_einvoice_allowances_array_check'
  ) then
    alter table public.invoices
      add constraint invoices_einvoice_allowances_array_check
      check (allowances_charges is null or jsonb_typeof(allowances_charges) = 'array')
      not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass
      and conname = 'invoices_einvoice_vat_breakdown_array_check'
  ) then
    alter table public.invoices
      add constraint invoices_einvoice_vat_breakdown_array_check
      check (vat_breakdown is null or jsonb_typeof(vat_breakdown) = 'array')
      not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoice_items'::regclass
      and conname = 'invoice_items_einvoice_allowances_array_check'
  ) then
    alter table public.invoice_items
      add constraint invoice_items_einvoice_allowances_array_check
      check (allowances_charges is null or jsonb_typeof(allowances_charges) = 'array')
      not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invoices'::regclass
      and conname = 'invoices_preceding_invoice_workspace_fkey'
  ) then
    if not exists (
      select 1
      from pg_index i
      join pg_class idx on idx.oid = i.indexrelid
      where i.indrelid = 'public.invoices'::regclass
        and idx.relname = 'invoices_company_id_id_unique'
        and i.indisunique
        and i.indisvalid
    ) then
      raise exception 'E-invoice correction reference requires the existing invoices_company_id_id_unique index';
    end if;

    alter table public.invoices
      add constraint invoices_preceding_invoice_workspace_fkey
      foreign key (company_id, preceding_invoice_id)
      references public.invoices(company_id, id)
      on delete restrict
      not valid;
  end if;
end;
$$;

comment on column public.companies.electronic_endpoint_scheme_id is 'Seller electronic address scheme identifier for structured invoice profiles.';
comment on column public.companies.electronic_endpoint_id is 'Seller electronic address identifier; distinct from a contact email.';
comment on column public.clients.electronic_endpoint_scheme_id is 'Buyer electronic address scheme identifier supplied by the buyer.';
comment on column public.clients.electronic_endpoint_id is 'Buyer electronic address identifier supplied by the buyer; never inferred from email.';
comment on column public.clients.buyer_reference is 'Buyer-provided reference for profiles or recipients that require BT-10.';
comment on column public.invoices.preceding_invoice_id is 'Optional same-workspace reference to the invoice corrected or credited by this document.';

commit;
