# Task 33311: core table privileges (manual approval required)

Scope: public.companies, app_access, billing_subscriptions, expenses, invoices,
invoice_items and invoice_payments. Remove only TRUNCATE, REFERENCES, TRIGGER
and MAINTAIN from anon and authenticated. No blanket revokes, CASCADE, role
membership changes, new grants, policy edits, data updates or default ACL edits.

## Dependencies

- Login uses Supabase Auth. The callback reads companies after authentication;
  onboarding posts to /api/workspaces, which checks entitlements and uses the
  server admin client to insert. Company context, proxy and workspace switching
  read owner-scoped rows. Keep existing company DML.
- Account resolution, billing routes and platform administration use server
  clients; subscription triggers and guarded RPCs update access. The exported
  app_access and billing_subscriptions owner policies cover reads only.
  No browser billing writes were established as necessary.
- Expense and invoice editors, repositories and payment flows use ordinary
  reads/writes and RPCs. Retain all current DML and column privileges for
  these paths, including invoker checks. No application role needs to install
  triggers, define foreign keys, empty tables or perform table maintenance.
  Existing triggers and constraints are not removed. Preserve roles used by
  migrations and DEFINER owners. A grant does not prove API reachability.
- No anonymous DML requirement identified here. Do not equate retained grants
  with necessity. Review anonymous DML and billing writes separately against
  public entry points, custom integrations, views and invoker functions.
  Never remove SELECT simply because a caller uses a service client elsewhere.

## Operator sequence

1. Confirm project, approved revision, PostgreSQL 17 and a recoverable backup.
   Run core-privileges-verification.sql alone as postgres in SQL Editor with
   no row limit. Save the complete BEFORE CSV privately. No user rows returned.
   Require 56 admin rows, all valid_target/direct_owner/effective true,
   inherited/column_acl false and any_column true for REFERENCES. Require
   21 preserve rows. Review defaults separately. Missing owner grants,
   grant options, additional paths or changed dependencies: stop. Verify no
   external maintenance or schema tooling runs as either client role.
2. Require isolated acceptance including browser login, workspace creation
   and switching, and explicit DBA approval. Freeze concurrent ACL/DDL changes.
   In a quiet window execute only ../migrations/20261230120000.sql as postgres.
   One atomic DO statement; NOWAIT locks fail on contention. On any failure
   stop, rerun verification and investigate. Do not replay older migrations.
3. Rerun core-privileges-verification.sql. Require 56 valid targets with
   direct_owner/effective/inherited/column_acl false and no true any_column.
   Compare preserve and defaults by item with BEFORE; require exact equality.
   Repeat approved synthetic smoke checks. Do not probe by truncating tables.
4. If rollback is authorized, require that exact BEFORE baseline and unchanged
   AFTER state first. Run core-privileges-rollback.sql once as postgres under
   the same change freeze. It restores only those 56 grants without grant
   options. Rerun verification and compare every row to BEFORE. On drift stop
   for DBA reconciliation, never restore ALL or reset the database.

## Separate reviews (not changes)

The eight PUBLIC EXECUTE differences are apply_billing_subscription_to_app_access
(DEFINER trigger), enforce_invoice_contract_scope, initialize_employee_number_settings,
prevent_finalized_invoice_content_change, prevent_finalized_invoice_delete,
prevent_finalized_invoice_item_change, prevent_invoice_document_snapshot_change
(invoker triggers), and invoice_revision_scope(uuid) (invoker predicate in
invoice trigger WHEN clauses). Trigger functions are not ordinary RPCs.
Check trigger creation roles and explicit role grants before restricting EXECUTE.
Keep predicate execution for legitimate statement callers. Removing PUBLIC
alone need not remove effective anon/authenticated execution. No function ACL
change is bundled here.

Default ACLs are creator-specific. The report lists explicit global and public
schema client/PUBLIC entries, not implicit built-in defaults. Local postgres
and supabase_admin defaults are not production evidence. For future objects
use a separate reviewed creator-specific policy: no blanket client table ALL,
explicit DML after RLS review, explicit function callers, review global PUBLIC
function execution before schema-specific changes. Test a new object for
each actual creator in isolation. Do not edit Supabase-managed roles here.
