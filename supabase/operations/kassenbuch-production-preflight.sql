-- READ ONLY. Run in Supabase SQL Editor before any Kassenbuch production change.
-- Does not inspect business rows, customer data, or secret values.
with
target_relations(schema_name, relation_name) as (
  values
    ('public', 'companies'),
    ('public', 'app_access'),
    ('public', 'billing_subscriptions'),
    ('public', 'admin_accounts'),
    ('public', 'workspace_addon_activations'),
    ('public', 'workspace_addon_entitlement_selections'),
    ('public', 'workspace_addon_entitlement_selection_state'),
    ('public', 'cash_book_registers'),
    ('public', 'cash_book_entries'),
    ('public', 'cash_book_transfers'),
    ('public', 'cash_book_reconciliations'),
    ('public', 'cash_book_reconciliation_adjustments'),
    ('public', 'cash_book_period_closures'),
    ('public', 'cash_book_receipt_attachments'),
    ('public', 'cash_book_receipt_details'),
    ('public', 'cash_book_settings'),
    ('storage', 'objects'),
    ('storage', 'buckets')
),
relations as (
  select tr.schema_name, tr.relation_name, c.oid, c.relkind, c.relrowsecurity,
         c.relforcerowsecurity, c.relowner
  from target_relations tr
  left join pg_catalog.pg_namespace n on n.nspname = tr.schema_name
  left join pg_catalog.pg_class c on c.relnamespace = n.oid and c.relname = tr.relation_name
),
table_roles(role_name) as (values ('anon'), ('authenticated'), ('service_role')),
table_privileges(privilege_name) as (
  values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
),
column_privileges(privilege_name) as (
  values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')
),
inventory(section, object_name, details) as (
  select 'relation', format('%I.%I', schema_name, relation_name),
    jsonb_build_object(
      'exists', oid is not null,
      'kind', relkind,
      'rls_enabled', relrowsecurity,
      'rls_forced', relforcerowsecurity,
      'owner', case when relowner is not null then pg_catalog.pg_get_userbyid(relowner) end
    )
  from relations

  union all
  select 'column', format('%I.%I.%I', n.nspname, c.relname, a.attname),
    jsonb_build_object(
      'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
      'nullable', not a.attnotnull,
      'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
      'identity', a.attidentity,
      'generated', a.attgenerated
    )
  from relations r
  join pg_catalog.pg_class c on c.oid = r.oid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum

  union all
  select 'constraint', format('%I.%I.%I', n.nspname, c.relname, con.conname),
    jsonb_build_object(
      'type', con.contype,
      'definition', pg_catalog.pg_get_constraintdef(con.oid, true),
      'validated', con.convalidated,
      'deferrable', con.condeferrable,
      'initially_deferred', con.condeferred
    )
  from relations r
  join pg_catalog.pg_class c on c.oid = r.oid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_constraint con on con.conrelid = c.oid

  union all
  select 'index', format('%I.%I.%I', n.nspname, t.relname, i.relname),
    jsonb_build_object('definition', pg_catalog.pg_get_indexdef(i.oid), 'valid', x.indisvalid, 'unique', x.indisunique)
  from relations r
  join pg_catalog.pg_class t on t.oid = r.oid
  join pg_catalog.pg_namespace n on n.oid = t.relnamespace
  join pg_catalog.pg_index x on x.indrelid = t.oid
  join pg_catalog.pg_class i on i.oid = x.indexrelid

  union all
  select 'rls_policy', format('%I.%I.%I', n.nspname, c.relname, p.polname),
    jsonb_build_object(
      'command', p.polcmd,
      'permissive', p.polpermissive,
      'roles', coalesce((select jsonb_agg(case when role_oid = 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(role_oid) end)
                         from unnest(p.polroles) role_oid), '[]'::jsonb),
      'using', pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      'with_check', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    )
  from relations r
  join pg_catalog.pg_class c on c.oid = r.oid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_policy p on p.polrelid = c.oid

  union all
  select 'effective_table_grant', format('%I.%I:%s', r.schema_name, r.relation_name, role_name),
    jsonb_build_object('privileges', coalesce(jsonb_agg(tp.privilege_name order by tp.privilege_name)
      filter (where pg_catalog.has_table_privilege(role_name, r.oid, tp.privilege_name)), '[]'::jsonb))
  from relations r
  cross join table_roles
  cross join table_privileges tp
  where r.oid is not null
  group by r.schema_name, r.relation_name, role_name

  union all
  select 'effective_column_grant', format('%I.%I.%I:%s', n.nspname, c.relname, a.attname, role_name),
    jsonb_build_object('privileges', jsonb_agg(tp.privilege_name order by tp.privilege_name)
      filter (where pg_catalog.has_column_privilege(role_name, c.oid, a.attnum, tp.privilege_name)))
  from relations r
  join pg_catalog.pg_class c on c.oid = r.oid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  cross join table_roles
  cross join column_privileges tp
  group by n.nspname, c.relname, a.attname, role_name, c.oid, a.attnum
  having bool_or(pg_catalog.has_column_privilege(role_name, c.oid, a.attnum, tp.privilege_name))

  union all
  select 'trigger', format('%I.%I.%I', n.nspname, c.relname, t.tgname),
    jsonb_build_object(
      'enabled', t.tgenabled <> 'D',
      'enabled_mode', t.tgenabled,
      'definition', pg_catalog.pg_get_triggerdef(t.oid, true),
      'function', t.tgfoid::regprocedure::text
    )
  from relations r
  join pg_catalog.pg_class c on c.oid = r.oid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_trigger t on t.tgrelid = c.oid and not t.tgisinternal

  union all
  select 'function', format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)),
    jsonb_build_object(
      'return_type', pg_catalog.pg_get_function_result(p.oid),
      'security_definer', p.prosecdef,
      'volatility', p.provolatile,
      'configuration', p.proconfig,
      'execute_anon', pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE'),
      'execute_authenticated', pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      'execute_service_role', pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE'),
      'definition', pg_catalog.pg_get_functiondef(p.oid)
    )
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and (p.proname like 'cash_book_%'
      or p.proname in (
        'set_workspace_addon_activation_audit',
        'set_workspace_addon_activation_with_limit_v1',
        'get_standard_addon_activation_limit_v1',
        'lock_account_addon_entitlement_v1',
        'apply_billing_subscription_event_v1',
        'set_workspace_addon_entitlement_selection_v1'
      ))

  union all
  select 'storage_bucket', 'cash-book-receipts',
    case
      when pg_catalog.to_regclass('storage.buckets') is null then jsonb_build_object('bucket_table_exists', false)
      else coalesce((
        select jsonb_agg(jsonb_build_object('id', x.bucket_id, 'public', x.is_public, 'file_size_limit', x.file_size_limit,
          'allowed_mime_types', x.allowed_mime_types))
        from xmltable(
          '/table/row'
          passing pg_catalog.query_to_xml(
            'select id, public as is_public, file_size_limit, allowed_mime_types from storage.buckets where id = ''cash-book-receipts''',
            false, true, ''
          )
          columns bucket_id text path 'id', is_public boolean path 'is_public',
            file_size_limit bigint path 'file_size_limit', allowed_mime_types text path 'allowed_mime_types'
        ) as x
      ), '[]'::jsonb)
    end

  union all
  select 'migration_history', 'supabase_migrations.schema_migrations',
    jsonb_build_object(
      'exists', pg_catalog.to_regclass('supabase_migrations.schema_migrations') is not null,
      'columns', coalesce((
        select jsonb_agg(jsonb_build_object('name', a.attname, 'type', pg_catalog.format_type(a.atttypid, a.atttypmod)) order by a.attnum)
        from pg_catalog.pg_attribute a
        where a.attrelid = pg_catalog.to_regclass('supabase_migrations.schema_migrations')
          and a.attnum > 0 and not a.attisdropped
      ), '[]'::jsonb)
    )
)
select section, object_name, details
from inventory
order by section, object_name;
