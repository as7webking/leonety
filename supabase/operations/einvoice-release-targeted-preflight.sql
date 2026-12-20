-- Read-only. Run before considering 20261215120000 and 20261215130000.
-- Indexes are not included in the general constraint export.
select n.nspname as schema_name, t.relname as table_name,
       idx.relname as index_name, i.indisunique, i.indisvalid,
       pg_get_indexdef(i.indexrelid) as definition
from pg_index i
join pg_class t on t.oid = i.indrelid
join pg_namespace n on n.oid = t.relnamespace
join pg_class idx on idx.oid = i.indexrelid
where n.nspname = 'public' and t.relname in ('invoices', 'invoice_items')
  and i.indisunique
order by t.relname, idx.relname;

select t.relname as table_name, c.conname, c.convalidated,
       pg_get_constraintdef(c.oid) as definition
from pg_constraint c
join pg_class t on t.oid = c.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname = 'public'
  and c.conname in (
    'invoices_einvoice_allowances_array_check',
    'invoices_einvoice_vat_breakdown_array_check',
    'invoice_items_einvoice_allowances_array_check',
    'invoices_preceding_invoice_workspace_fkey'
  )
order by t.relname, c.conname;

select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('incoming-e-invoices', 'issued-invoice-artifacts');
