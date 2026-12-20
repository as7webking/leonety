-- Read-only. Run before and after the approved deployment; missing objects
-- produce exists=false rather than a missing-relation error.
with expected(name) as (
  values ('incoming_einvoice_documents'), ('issued_invoice_artifacts')
), targets as (
  select c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in (select name from expected)
    and c.relkind in ('r', 'p')
)
select 'exists' as kind, name as object,
  jsonb_build_object('exists', exists(select 1 from targets t where t.relname = e.name)) as details
from expected e
union all
select 'rls', relname, jsonb_build_object('enabled', relrowsecurity,
  'forced', relforcerowsecurity) from targets
union all
select 'column', t.relname, jsonb_build_object('name', a.attname,
  'type', format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull)
from targets t join pg_attribute a on a.attrelid = t.oid
where a.attnum > 0 and not a.attisdropped
union all
select 'constraint', t.relname, jsonb_build_object('name', c.conname,
  'definition', pg_get_constraintdef(c.oid), 'validated', c.convalidated)
from targets t join pg_constraint c on c.conrelid = t.oid
union all
select 'trigger', t.relname, jsonb_build_object('definition', pg_get_triggerdef(g.oid),
  'enabled', g.tgenabled)
from targets t join pg_trigger g on g.tgrelid = t.oid where not g.tgisinternal
union all
select 'policy', p.tablename, to_jsonb(p)
from pg_policies p join targets t on t.relname = p.tablename where p.schemaname = 'public'
union all
select 'privileges', t.relname, jsonb_build_object('role', r.role,
  'select', has_table_privilege(r.role, t.oid, 'SELECT'),
  'insert', has_any_column_privilege(r.role, t.oid, 'INSERT'),
  'update', has_any_column_privilege(r.role, t.oid, 'UPDATE'),
  'delete', has_table_privilege(r.role, t.oid, 'DELETE'))
from targets t cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
union all
select 'function', p.proname, jsonb_build_object('definition', pg_get_functiondef(p.oid),
  'anon_execute', has_function_privilege('anon', p.oid, 'EXECUTE'),
  'authenticated_execute', has_function_privilege('authenticated', p.oid, 'EXECUTE'))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'reject_issued_invoice_artifact_mutation' and p.prokind = 'f'
union all
select 'bucket', b.id, jsonb_build_object('public', b.public,
  'size_limit', b.file_size_limit, 'mime_types', b.allowed_mime_types)
from storage.buckets b where b.id in ('incoming-e-invoices', 'issued-invoice-artifacts')
union all
select 'storage_policy', p.tablename, to_jsonb(p) from pg_policies p
where p.schemaname = 'storage' and p.tablename = 'objects'
order by kind, object;
