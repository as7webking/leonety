import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const migrationUrl = new URL('../../supabase/migrations/20261215130000.sql', import.meta.url)
const routeUrl = new URL('../app/api/invoices/[invoiceId]/electronic-document/route.ts', import.meta.url)

test('issued electronic artifacts are workspace-scoped, private, immutable and deduplicated', async () => {
  const migration = await readFile(migrationUrl, 'utf8')
  assert.match(migration, /unique \(company_id, invoice_id, format\)/)
  assert.match(migration, /foreign key \(company_id, invoice_id\)[\s\S]*references public\.invoices\(company_id, id\) on delete restrict/)
  assert.match(migration, /enable row level security/i)
  assert.match(migration, /revoke all on public\.issued_invoice_artifacts from anon, authenticated/i)
  assert.match(migration, /before update or delete[\s\S]*reject_issued_invoice_artifact_mutation/)
  assert.match(migration, /values \('issued-invoice-artifacts', 'issued-invoice-artifacts', false/)
})

test('artifact API only generates from issued schema-v5 snapshots and exposes short-lived authorized links', async () => {
  const route = await readFile(routeUrl, 'utf8')
  assert.match(route, /authorizeIncomingEInvoiceWorkspace/)
  assert.match(route, /issued_at, document_snapshot/)
  assert.match(route, /if \(!invoice\.issued_at \|\| !snapshot\)/)
  assert.match(route, /snapshot\.schemaVersion !== 5 \|\| !snapshot\.electronicInvoice/)
  assert.match(route, /generateXRechnungUblArtifact\([\s\S]*snapshot\.electronicInvoice/)
  assert.match(route, /source_snapshot_sha256/)
  assert.match(route, /createSignedUrl\([\s\S]*60/)
  assert.match(route, /Cache-Control': 'private, no-store'/)
  assert.doesNotMatch(route, /\.from\('invoices'\)[\s\S]{0,300}\.update\(/)
})
