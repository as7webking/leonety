-- READ ONLY. Run in Supabase SQL Editor before any Kassenbuch production change.
-- Export all rows. Compare by section/object_name on matching PostgreSQL versions.
-- Definitions may contain literals: export SHA-256 fingerprints, not source or settings.
-- Privilege names below are arguments to catalog checks, never SQL commands.
with
target_relations(schema_name, relation_name) as (
  values
    ('public', 'workspace_addon_events'),
    ('public', 'workspace_addon_lifecycle'),
    ('public', 'cash_book_invoice_payments'),
    ('public', 'invoices'),
    ('public', 'invoice_items'),
    ('public', 'issued_invoice_artifacts'),
    ('public', 'incoming_einvoice_documents'),
    ('public', 'expenses'),
    ('public', 'invoice_payments'),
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
history as (
  select c.oid, a.attnum, n.oid as schema_oid
  from (select 1) anchor
  left join pg_catalog.pg_namespace n on n.nspname='supabase_migrations'
  left join pg_catalog.pg_class c on c.relnamespace=n.oid
    and c.relname='schema_migrations' and c.relkind in ('r','p')
  left join pg_catalog.pg_attribute a on a.attrelid=c.oid and a.attname='version'
    and not a.attisdropped and a.atttypid in ('text'::regtype,'varchar'::regtype,'bigint'::regtype)
),
inventory(section, object_name, details) as (
  select 'relation', format('%I.%I', schema_name, relation_name),
    jsonb_build_object(
      'exists', oid is not null,
      'kind', relkind,
      'view_sha256', case when relkind='v' then encode(sha256(convert_to(pg_catalog.pg_get_viewdef(oid, false),'UTF8')),'hex') end,
      'security_invoker', (select 'security_invoker=true'=any(reloptions) from pg_catalog.pg_class where oid=relations.oid),
      'rls_enabled', relrowsecurity,
      'rls_forced', relforcerowsecurity,
      'owner', case when pg_catalog.pg_get_userbyid(relowner) in ('postgres','supabase_admin','supabase_storage_admin') then pg_catalog.pg_get_userbyid(relowner) else 'other' end
    )
  from relations

  union all
  select 'column', format('%I.%I.%I', n.nspname, c.relname, a.attname),
    jsonb_build_object(
      'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
      'nullable', not a.attnotnull,
      'default_sha256', encode(sha256(convert_to(pg_catalog.pg_get_expr(d.adbin, d.adrelid),'UTF8')),'hex'),
      'default', case when d.oid is null then null
        when pg_catalog.pg_get_expr(d.adbin,d.adrelid) in ('false','true','0','1','now()','gen_random_uuid()','clock_timestamp()','CURRENT_DATE','CURRENT_TIMESTAMP')
        then pg_catalog.pg_get_expr(d.adbin,d.adrelid) else 'compare fingerprint' end,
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
      'definition_sha256', encode(sha256(convert_to(pg_catalog.pg_get_constraintdef(con.oid,false),'UTF8')),'hex'),
      'columns', (select jsonb_agg(a.attname order by k.pos) from unnest(con.conkey) with ordinality k(num,pos)
        join pg_attribute a on a.attrelid=con.conrelid and a.attnum=k.num),
      'references', (select format('%I.%I',schema_name,relation_name) from relations where oid=con.confrelid),
      'referenced_columns', (select jsonb_agg(a.attname order by k.pos) from unnest(con.confkey) with ordinality k(num,pos)
        join pg_attribute a on a.attrelid=con.confrelid and a.attnum=k.num),
      'on_delete', con.confdeltype, 'on_update', con.confupdtype,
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
    jsonb_build_object('definition_sha256', encode(sha256(convert_to(pg_catalog.pg_get_indexdef(i.oid),'UTF8')),'hex'), 'ready', x.indisready, 'valid', x.indisvalid, 'unique', x.indisunique)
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
      'roles', coalesce((select jsonb_agg(case when role_oid = 0 then 'PUBLIC' when pg_catalog.pg_get_userbyid(role_oid) in ('anon','authenticated','service_role') then pg_catalog.pg_get_userbyid(role_oid) else 'other' end)
                         from unnest(p.polroles) role_oid), '[]'::jsonb),
      'using_sha256', encode(sha256(convert_to(pg_catalog.pg_get_expr(p.polqual, p.polrelid),'UTF8')),'hex'),
      'with_check_sha256', encode(sha256(convert_to(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid),'UTF8')),'hex')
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
      'enabled', t.tgenabled in ('O','A'),
      'enabled_mode', t.tgenabled,
      'definition_sha256', encode(sha256(convert_to(pg_catalog.pg_get_triggerdef(t.oid,false),'UTF8')),'hex'),
      'row_level', (t.tgtype & 1)<>0, 'before', (t.tgtype & 2)<>0,
      'on_insert', (t.tgtype & 4)<>0, 'on_delete', (t.tgtype & 8)<>0, 'on_update', (t.tgtype & 16)<>0,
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
      'search_path', coalesce((select case when option_value in ('""','public','pg_catalog','pg_catalog, public')
        then option_value else 'custom' end from pg_catalog.pg_options_to_table(p.proconfig)
        where option_name='search_path'), 'inherited'),
      'owner_is_postgres', p.proowner='postgres'::regrole,
      'execute_public', exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) g
        where g.grantee=0 and g.privilege_type='EXECUTE'),
      'execute_anon', pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE'),
      'execute_authenticated', pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      'execute_service_role', pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE'),
      'definition_sha256', encode(sha256(convert_to(pg_catalog.pg_get_functiondef(p.oid),'UTF8')),'hex')
    )
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prokind = 'f'
    and (left(p.proname,10) = 'cash_book_'
      or exists(select from pg_trigger t join relations r on r.oid=t.tgrelid
                where t.tgfoid=p.oid and not t.tgisinternal)
      or p.proname in (
        'record_workspace_addon_event', 'capture_invoice_cash_mode', 'stamp_finance_record',
        'manageable_invoice_ids', 'invoice_revision_scope', 'manage_saved_invoice',
        'set_workspace_addon_activation_audit',
        'set_workspace_addon_activation_with_limit_v1',
        'get_standard_addon_activation_limit_v1',
        'lock_account_addon_entitlement_v1',
        'apply_billing_subscription_event_v1',
        'set_workspace_addon_entitlement_selection_v1'
      ))

  union all
  select 'storage_bucket', b.id,
    jsonb_build_object('exists', s.id is not null, 'public', s.public,
      'file_size_limit', s.file_size_limit,
      'allowed_mime_types', (select jsonb_agg(case when m in ('application/pdf','image/jpeg','image/png','image/webp',
        'application/xml','text/xml') then m else 'other' end order by m) from unnest(s.allowed_mime_types) m))
  from (values ('cash-book-receipts'),('incoming-e-invoices'),('issued-invoice-artifacts')) b(id)
  left join storage.buckets s on s.id=b.id

  union all
  -- A fixed SELECT behind a privilege guard avoids parsing a missing history table.
  select 'migration_history','supabase_migrations.schema_migrations',
    jsonb_build_object('table_visible',oid is not null,'version_supported',attnum is not null,
      'versions',case when attnum is not null and has_schema_privilege(schema_oid,'USAGE')
        and has_column_privilege(oid,attnum,'SELECT') then (
          select coalesce(jsonb_agg(v order by v),'[]'::jsonb)
          from xmltable('/table/row' passing pg_catalog.query_to_xml(
            $history$select version::text as v from supabase_migrations.schema_migrations
              where version::text in (
                '20261120120000','20261126190000','20261128110000','20261128120000',
                '20261201120000','20261201130000','20261201135000','20261201140000','20261201150000',
                '20261202120000','20261203100000','20261205120000','20261207120000',
                '20261207150000','20261207160000','20261208100000','20261214120000',
                '20261215120000','20261215130000','20261224120000','20261224150000',
                '20261225130000','20261228130000','20261229120000')$history$,false,false,'')
            columns v text path 'v') versions
        ) end)
  from history
)
select section, object_name, details, count(*) over () as export_rows,
       current_setting('server_version_num') as postgres_version
from inventory
order by section, object_name;
