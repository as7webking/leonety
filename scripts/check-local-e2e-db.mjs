import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function getDisposableProjectId(dir, confirmed) {
  if (!dir || confirmed !== 'YES') {
    throw new Error('Set E2E_SUPABASE_WORKDIR and E2E_CONFIRM_DISPOSABLE=YES')
  }
  const config = readFileSync(resolve(dir, 'supabase/config.toml'), 'utf8')
  const id = config.match(/^project_id\s*=\s*"([^"]+)"\s*$/m)?.[1]
  const api = config.split(/^\[api\][ \t]*$/m)[1]?.split(/^\[/m)[0] ?? ''
  if (!id || !/^leonety-e2e-[a-z0-9-]+$/.test(id)
    || !/^port\s*=\s*55321\s*$/m.test(api)
    || existsSync(resolve(dir, 'supabase/.temp/project-ref'))) {
    throw new Error('Expected an unlinked leonety-e2e-* project with API port 55321')
  }
  return id
}

export function checkDisposableSchema(dir, confirmed) {
  const id = getDisposableProjectId(dir, confirmed)
  // Query only the named disposable container; no application rows or credentials.
  const sql = `WITH required(name) AS (SELECT unnest(ARRAY[
    'companies','clients','invoices','invoice_items','invoice_payments','incomes','expenses',
    'time_entries','app_access','workspace_addon_activations',
    'workspace_addon_entitlement_selections','workspace_addon_entitlement_selection_state',
    'cash_book_entries','cash_book_registers','cash_book_transfers','cash_book_reconciliations',
    'cash_book_reconciliation_adjustments','cash_book_period_closures','cash_book_receipt_attachments',
    'cash_book_receipt_details','cash_book_settings','incoming_einvoice_documents','issued_invoice_artifacts'
  ]::text[])), buckets(id) AS (SELECT unnest(ARRAY[
    'cash-book-receipts','incoming-e-invoices','issued-invoice-artifacts'
  ]::text[]))
  SELECT 'table:' || r.name FROM required r
  LEFT JOIN pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = r.name AND c.relkind IN ('r','p')
  WHERE c.oid IS NULL OR NOT c.relrowsecurity
  UNION ALL
  SELECT 'bucket:' || b.id FROM buckets b LEFT JOIN storage.buckets s ON s.id = b.id
  WHERE s.id IS NULL OR s.public IS DISTINCT FROM false`;
  const missing = execFileSync('docker', [
    'exec', `supabase_db_${id}`, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  if (missing) throw new Error(`Incomplete disposable schema (missing or unsafe):\n${missing}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkDisposableSchema(process.env.E2E_SUPABASE_WORKDIR, process.env.E2E_CONFIRM_DISPOSABLE)
  console.log('Disposable schema preflight passed')
}
