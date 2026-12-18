-- Read-only metadata inspection. Run manually in the intended project.
-- Does not establish migration history or runtime authorization.
with expected(name) as (values
  ('companies'), ('invoices'), ('invoice_items'), ('contracts'), ('contract_versions'),
  ('workspace_addon_activations'), ('workspace_addon_entitlement_selections'),
  ('workspace_addon_entitlement_selection_state'), ('cash_book_registers'),
  ('cash_book_entries'), ('cash_book_reconciliations'), ('cash_book_period_closures'),
  ('cash_book_settings'), ('issued_invoice_artifacts'), ('incoming_einvoice_documents')
), targets as (
  select c.oid, n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
    and (c.relname like 'cash\_book\_%' escape '\'
      or c.relname like 'workspace\_addon\_%' escape '\'
      or c.relname in ('companies', 'invoices', 'invoice_items', 'contracts',
        'contract_versions', 'issued_invoice_artifacts', 'incoming_einvoice_documents'))
)
select 'expected_table' as kind, name as object,
  jsonb_build_object('exists', to_regclass('public.' || name) is not null) as details from expected
union all
select 'table' as kind, relname as object, jsonb_build_object(
  'rls', relrowsecurity, 'force_rls', relforcerowsecurity) as details from targets
union all
select 'column', t.relname, jsonb_build_object('name', a.attname,
  'type', format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull)
from targets t join pg_attribute a on a.attrelid = t.oid
where a.attnum > 0 and not a.attisdropped
union all
select 'constraint', t.relname, jsonb_build_object('name', c.conname,
  'definition', pg_get_constraintdef(c.oid))
from targets t join pg_constraint c on c.conrelid = t.oid
union all
select 'trigger', t.relname, jsonb_build_object('name', g.tgname,
  'enabled', g.tgenabled, 'definition', pg_get_triggerdef(g.oid))
from targets t join pg_trigger g on g.tgrelid = t.oid where not g.tgisinternal
union all
select 'policy', p.tablename, to_jsonb(p) from pg_policies p
join targets t on t.nspname = p.schemaname and t.relname = p.tablename
union all
select 'role_privileges', t.relname, jsonb_build_object('role', r.role,
  'select', has_table_privilege(r.role, t.oid, 'SELECT'),
  'insert', has_table_privilege(r.role, t.oid, 'INSERT'),
  'update', has_table_privilege(r.role, t.oid, 'UPDATE'),
  'delete', has_table_privilege(r.role, t.oid, 'DELETE'))
from targets t cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
union all
select 'column_privileges', t.relname, jsonb_build_object('column', a.attname,
  'role', r.role, 'insert', has_column_privilege(r.role, t.oid, a.attnum, 'INSERT'),
  'update', has_column_privilege(r.role, t.oid, a.attnum, 'UPDATE'))
from targets t join pg_attribute a on a.attrelid = t.oid
cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
where a.attnum > 0 and not a.attisdropped
union all
select 'function', p.proname, jsonb_build_object('arguments', pg_get_function_identity_arguments(p.oid),
  'result', pg_get_function_result(p.oid), 'security_definer', p.prosecdef,
  'definition', pg_get_functiondef(p.oid),
  'anon_execute', has_function_privilege('anon', p.oid, 'EXECUTE'),
  'authenticated_execute', has_function_privilege('authenticated', p.oid, 'EXECUTE'))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f' and
  (p.proname like 'cash\_book\_%' escape '\' or p.proname like '%addon%'
   or p.proname in ('prevent_finalized_invoice_content_change', 'prevent_finalized_invoice_delete',
    'prevent_finalized_invoice_item_change', 'guard_contract_finalized_immutability',
    'guard_contract_version_immutability', 'reject_issued_invoice_artifact_mutation'))
union all
select 'bucket', b.id, jsonb_build_object('public', b.public, 'size_limit', b.file_size_limit,
  'mime_types', b.allowed_mime_types) from storage.buckets b
where b.id in ('incoming-e-invoices', 'issued-invoice-artifacts', 'cash-book-receipts')
union all
select 'storage_policy', p.tablename, to_jsonb(p) from pg_policies p
where p.schemaname = 'storage' and p.tablename = 'objects'
union all
select 'history_table', 'supabase_migrations.schema_migrations',
  jsonb_build_object('exists', to_regclass('supabase_migrations.schema_migrations') is not null)
order by kind, object;
