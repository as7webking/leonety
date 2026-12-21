import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getDisposableProjectId } from './check-local-e2e-db.mjs'

const dir = process.env.E2E_SUPABASE_WORKDIR
const id = getDisposableProjectId(dir, process.env.E2E_CONFIRM_DISPOSABLE)
if (id !== 'leonety-e2e-local' || process.env.E2E_RESTORE_EMPTY !== 'YES') {
  throw new Error('Require leonety-e2e-local and E2E_RESTORE_EMPTY=YES')
}
const container = `supabase_db_${id}`
const run = (sql, singleTransaction = false) => execFileSync('docker', [
  'exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-q', ...(singleTransaction ? ['--single-transaction'] : []),
], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 })

const emptyGuard = `DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S'))
    OR EXISTS (SELECT 1 FROM auth.users)
    OR EXISTS (SELECT 1 FROM storage.buckets) THEN
    RAISE EXCEPTION 'Refusing restore: local database is not empty';
  END IF;
END
$guard$;
`;
const source = readFileSync(resolve('supabase/baseline/production-public-schema.sql'), 'utf8')
if (createHash('sha256').update(source).digest('hex') !== '950e5615d1b3737352137eaae12dfac1714f74753894d782f22fcb76c089dfa8') {
  throw new Error('Snapshot changed; review schema and ACLs before restore')
}
const snapshot = source.replace(/^SET row_security = off;\r?\n/gm, '')
const aclDefaults = `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
`;
const verify = `DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY['cash_book_entries','cash_book_registers',
      'cash_book_transfers','cash_book_reconciliations','cash_book_period_closures',
      'cash_book_receipt_attachments','cash_book_receipt_details','cash_book_settings',
      'cash_book_reconciliation_adjustments','incoming_einvoice_documents',
      'issued_invoice_artifacts','workspace_addon_activations',
      'workspace_addon_entitlement_selections','workspace_addon_entitlement_selection_state']) t(name)
    WHERE to_regclass('public.' || name) IS NULL
      OR has_table_privilege('anon', 'public.' || name, 'INSERT,UPDATE,DELETE')
      OR has_table_privilege('authenticated', 'public.' || name, 'INSERT,UPDATE,DELETE')
  ) THEN RAISE EXCEPTION 'Protected table ACL mismatch; restore rolled back'; END IF;
END
$guard$;
`;
// The snapshot is a current-state schema, not a historical migration ledger.
try {
  run(emptyGuard + aclDefaults + snapshot + '\n' + verify, true)
} catch {
  throw new Error('Local restore failed and was rolled back. Inspect the snapshot and ACLs before retrying.')
}
console.log('Public schema restored locally. Storage, Auth triggers and runtime authorization still require verification.')
