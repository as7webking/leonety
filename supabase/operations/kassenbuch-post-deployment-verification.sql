-- READ ONLY metadata verification after the reviewed migrations are deployed.
-- Results describe schema/security metadata only; they do not prove runtime authorization.
with
expected_relations(schema_name, relation_name) as (
  values
    ('public', 'workspace_addon_events'),
    ('public', 'cash_book_invoice_payments'),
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
    ('public', 'cash_book_settings')
),
relation_checks as (
  select format('%I.%I', e.schema_name, e.relation_name) as item,
    case when c.oid is null then 'MISSING'
         when c.relrowsecurity then 'PRESENT_RLS_ENABLED'
         else 'PRESENT_RLS_DISABLED' end as result,
    jsonb_build_object('rls_forced', c.relforcerowsecurity, 'kind', c.relkind) as details
  from expected_relations e
  left join pg_catalog.pg_namespace n on n.nspname = e.schema_name
  left join pg_catalog.pg_class c on c.relnamespace = n.oid and c.relname = e.relation_name
),
expected_functions(function_name, expected_return, needs_authenticated_execute, needs_service_execute, must_deny_anon, must_share_lock) as (
  values
    ('cash_book_reverse_entry_v1', 'uuid', true, false, true, false),
    ('cash_book_link_payment_v1', 'uuid', true, false, true, false),
    ('cash_book_assert_access', 'void', false, false, true, true),
    ('cash_book_can_read_v1', 'boolean', true, false, true, false),
    ('cash_book_create_register_details_v1', 'uuid', true, false, true, false),
    ('cash_book_update_register_v1', 'void', true, false, true, false),
    ('cash_book_set_register_active_v1', 'void', true, false, true, false),
    ('cash_book_get_register_balances_v1', null, true, false, true, false),
    ('cash_book_post_entry_v2', 'uuid', true, false, true, false),
    ('cash_book_correct_entry_v2', null, true, false, true, false),
    ('cash_book_transfer_between_registers_v1', 'uuid', true, false, true, false),
    ('cash_book_reconcile_v1', 'uuid', true, false, true, false),
    ('cash_book_reconcile_denominations_v1', 'uuid', true, false, true, false),
    ('cash_book_adjust_reconciliation_v1', null, true, false, true, false),
    ('cash_book_close_period_v2', 'uuid', true, false, true, false),
    ('cash_book_attach_receipt_v1', null, true, false, true, false),
    ('cash_book_attach_receipt_v2', null, true, false, true, false),
    ('cash_book_save_settings_v1', 'jsonb', true, false, true, false),
    ('set_workspace_addon_activation_with_limit_v1', 'jsonb', false, true, true, false),
    ('set_workspace_addon_entitlement_selection_v1', 'jsonb', false, true, true, false),
    ('get_standard_addon_activation_limit_v1', 'integer', false, true, true, false)
),
function_checks as (
  select e.function_name as item,
    case when p.oid is null then 'MISSING'
         when e.expected_return is not null and pg_catalog.pg_get_function_result(p.oid) <> e.expected_return then 'RETURN_TYPE_MISMATCH'
         when e.needs_service_execute and pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') then 'UNEXPECTED_USER_EXECUTE'
         when e.must_share_lock and p.prosrc not ilike '%for share%' then 'SHARE_LOCK_MISSING'
         when e.needs_authenticated_execute and not pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') then 'AUTHENTICATED_EXECUTE_MISSING'
         when e.needs_service_execute and not pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') then 'SERVICE_ROLE_EXECUTE_MISSING'
         when e.must_deny_anon and pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') then 'ANON_EXECUTE_GRANTED'
         else 'PRESENT_CHECKS_OK' end as result,
    jsonb_build_object(
      'identity_arguments', case when p.oid is not null then pg_catalog.pg_get_function_identity_arguments(p.oid) end,
      'return_type', case when p.oid is not null then pg_catalog.pg_get_function_result(p.oid) end,
      'security_definer', p.prosecdef,
      'authenticated_execute', case when p.oid is not null then pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') end,
      'service_role_execute', case when p.oid is not null then pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') end,
      'anon_execute', case when p.oid is not null then pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') end,
      'source_has_for_share', case when p.oid is not null then p.prosrc ilike '%for share%' end
    ) as details
  from expected_functions e
  left join lateral (
    select p.* from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = e.function_name
    -- Show every overload; compare identities against the migration.
  ) p on true
),
expected_policies(schema_name, relation_name, policy_name) as (
  values
    ('public', 'workspace_addon_events', 'read_owned_addon_events'),
    ('public', 'cash_book_invoice_payments', 'invoice_link_history'),
    ('public', 'workspace_addon_entitlement_selections', 'workspace_addon_entitlement_selections_owner_select'),
    ('public', 'workspace_addon_entitlement_selection_state', 'workspace_addon_entitlement_selection_state_owner_select'),
    ('public', 'workspace_addon_activations', 'workspace_addon_activations_owner_select'),
    ('public', 'workspace_addon_activations', 'workspace_addon_activations_owner_insert'),
    ('public', 'workspace_addon_activations', 'workspace_addon_activations_owner_update'),
    ('public', 'cash_book_registers', 'cash_book_registers_owner_read'),
    ('public', 'cash_book_entries', 'cash_book_entries_owner_read'),
    ('public', 'cash_book_transfers', 'cash_book_transfers_owner_read'),
    ('public', 'cash_book_reconciliations', 'cash_book_reconciliations_owner_read'),
    ('public', 'cash_book_reconciliation_adjustments', 'cash_book_reconciliation_adjustments_owner_read'),
    ('public', 'cash_book_period_closures', 'cash_book_period_closures_owner_read'),
    ('public', 'cash_book_receipt_attachments', 'cash_book_receipt_attachments_owner_read'),
    ('public', 'cash_book_receipt_details', 'cash_book_receipt_details_owner_read'),
    ('public', 'cash_book_settings', 'cash_book_settings_owner_read'),
    ('storage', 'objects', 'cash_book_receipts_no_direct_user_access')
),
policy_checks as (
  select format('%I.%I.%I', e.schema_name, e.relation_name, e.policy_name) as item,
    case when p.oid is null then 'MISSING' else 'PRESENT_INSPECT_EXPRESSION' end as result,
    jsonb_build_object(
      'command', p.polcmd,
      'roles', case when p.oid is not null then
        (select jsonb_agg(case when role_oid = 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(role_oid) end)
         from unnest(p.polroles) role_oid) end,
      'using', case when p.oid is not null then pg_catalog.pg_get_expr(p.polqual, p.polrelid) end,
      'with_check', case when p.oid is not null then pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) end
    ) as details
  from expected_policies e
  left join pg_catalog.pg_namespace n on n.nspname = e.schema_name
  left join pg_catalog.pg_class c on c.relnamespace = n.oid and c.relname = e.relation_name
  left join pg_catalog.pg_policy p on p.polrelid = c.oid and p.polname = e.policy_name
),
expected_triggers(schema_name, relation_name, trigger_name) as (
  values
    ('public', 'workspace_addon_activations', 'record_workspace_addon_event'),
    ('public', 'cash_book_invoice_payments', 'invoice_link_immutable'),
    ('public', 'cash_book_entries', 'zz_stamp_cash_posting'),
    ('public', 'cash_book_entries', 'cash_book_entries_append_only'),
    ('public', 'cash_book_entries', 'cash_book_entries_require_opening_first'),
    ('public', 'cash_book_entries', 'cash_book_entries_validate_date'),
    ('public', 'cash_book_registers', 'cash_book_registers_identity'),
    ('public', 'cash_book_transfers', 'cash_book_transfers_append_only'),
    ('public', 'cash_book_reconciliations', 'cash_book_reconciliations_immutable'),
    ('public', 'cash_book_reconciliation_adjustments', 'cash_book_reconciliation_adjustments_immutable'),
    ('public', 'cash_book_period_closures', 'cash_book_period_closures_immutable'),
    ('public', 'cash_book_receipt_attachments', 'cash_book_receipt_attachments_immutable'),
    ('public', 'cash_book_receipt_details', 'cash_book_receipt_details_immutable'),
    ('public', 'cash_book_settings', 'cash_book_settings_set_audit'),
    ('public', 'workspace_addon_activations', 'workspace_addon_activations_set_audit')
),
trigger_checks as (
  select format('%I.%I.%I', e.schema_name, e.relation_name, e.trigger_name) as item,
    case when t.oid is null then 'MISSING'
         when t.tgenabled not in ('O','A') then 'DISABLED'
         else 'PRESENT_ENABLED' end as result,
    jsonb_build_object(
      'enabled_mode', t.tgenabled,
      'definition', case when t.oid is not null then pg_catalog.pg_get_triggerdef(t.oid, true) end,
      'function', case when t.oid is not null then t.tgfoid::regprocedure::text end
    ) as details
  from expected_triggers e
  left join pg_catalog.pg_namespace n on n.nspname = e.schema_name
  left join pg_catalog.pg_class c on c.relnamespace = n.oid and c.relname = e.relation_name
  left join pg_catalog.pg_trigger t on t.tgrelid = c.oid and t.tgname = e.trigger_name and not t.tgisinternal
),
direct_write_grant_checks as (
  select format('%I.%I:%s', e.schema_name, e.relation_name, role_name) as item,
    case when bool_or(pg_catalog.has_table_privilege(role_name, c.oid, p.privilege_name)) then 'DIRECT_TABLE_WRITE_GRANTED'
         when pg_catalog.has_any_column_privilege(role_name, c.oid, 'INSERT,UPDATE') then 'DIRECT_COLUMN_WRITE_GRANTED'
         else 'NO_DIRECT_TABLE_WRITE' end as result,
    jsonb_build_object('table_write_privileges', coalesce(jsonb_agg(p.privilege_name order by p.privilege_name)
      filter (where pg_catalog.has_table_privilege(role_name, c.oid, p.privilege_name)), '[]'::jsonb)) as details
  from expected_relations e
  join pg_catalog.pg_namespace n on n.nspname = e.schema_name
  join pg_catalog.pg_class c on c.relnamespace = n.oid and c.relname = e.relation_name
  cross join (values ('anon'), ('authenticated')) roles(role_name)
  cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(privilege_name)
  group by e.schema_name, e.relation_name, c.oid, role_name
),
checks as (
  select 'relation'::text as category, item, result, details from relation_checks
  union all
  select 'function'::text, item, result, details from function_checks
  union all
  select 'policy'::text, item, result, details from policy_checks
  union all
  select 'trigger'::text, item, result, details from trigger_checks
  union all
  select 'direct_write_grant'::text, item, result, details from direct_write_grant_checks
  union all
  select 'view', 'public.workspace_addon_lifecycle',
    case when exists (select from pg_class where oid=to_regclass('public.workspace_addon_lifecycle')
      and relkind='v' and 'security_invoker=true'=any(reloptions)
      and has_table_privilege('authenticated',oid,'SELECT')) then 'INVOKER_VIEW_PRESENT'
      else 'MISSING_OR_INVALID_VIEW' end, '{}'::jsonb
  union all
  select 'storage_bucket', 'cash-book-receipts',
    case when exists (
      select from storage.buckets where id='cash-book-receipts' and public=false
        and file_size_limit=10485760 and cardinality(allowed_mime_types)=4
        and allowed_mime_types @> array['application/pdf','image/jpeg','image/png','image/webp']::text[]
    ) then 'PRIVATE_BUCKET_PRESENT' else 'MISSING_OR_INVALID_BUCKET' end,
    jsonb_build_object('private_bucket_expected', true)
  union all
  select 'migration_history'::text, 'supabase_migrations.schema_migrations',
    case when pg_catalog.to_regclass('supabase_migrations.schema_migrations') is null then 'HISTORY_NOT_TRACKED_HERE'
         else 'TABLE_PRESENT_VERSIONS_REQUIRE_MANUAL_REVIEW' end,
    jsonb_build_object('relation_exists', pg_catalog.to_regclass('supabase_migrations.schema_migrations') is not null)
)
select category, item, result, details
from checks
order by category, item;
