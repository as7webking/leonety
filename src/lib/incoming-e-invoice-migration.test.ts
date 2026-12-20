import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const migrationUrl = new URL('../../supabase/migrations/20261215120000.sql', import.meta.url)

test('incoming e-invoice migration keeps uploads private and grants no direct writes', async () => {
  const migration = await readFile(migrationUrl, 'utf8')
  assert.match(migration, /create table public\.incoming_einvoice_documents/)
  assert.match(migration, /enable row level security/)
  assert.match(migration, /grant select on public\.incoming_einvoice_documents to authenticated/)
  assert.match(migration, /revoke all on public\.incoming_einvoice_documents from anon, authenticated/)
  assert.match(migration, /c\.owner_id = auth\.uid\(\)/)
  assert.match(migration, /values \('incoming-e-invoices', 'incoming-e-invoices', false/)
  assert.doesNotMatch(migration, /public,\s*true/i)
})

test('incoming invoice endpoints authenticate before using private workspace storage', async () => {
  const uploadRoute = await readFile(new URL('../app/api/incoming-e-invoices/route.ts', import.meta.url), 'utf8')
  const accessRoute = await readFile(new URL('../app/api/incoming-e-invoices/[documentId]/route.ts', import.meta.url), 'utf8')
  assert.match(uploadRoute, /authorizeIncomingEInvoiceWorkspace\(parsed\.data\.companyId\)/)
  assert.match(uploadRoute, /INCOMING_EINVOICE_MAX_BYTES/)
  assert.match(uploadRoute, /processing_status: processingStatus/)
  assert.match(uploadRoute, /if \(duplicateCheckError\) return NextResponse\.json/)
  assert.match(uploadRoute, /if \(candidateError\) return NextResponse\.json/)
  assert.doesNotMatch(uploadRoute, /from\(['"]expenses['"]\][\s\S]*insert/)
  assert.match(accessRoute, /\.eq\('id', documentId\)\.eq\('company_id', companyId\)/)
  assert.match(accessRoute, /createSignedUrl\(document\.storage_path, 60/)
  assert.match(accessRoute, /\.eq\('id', documentId\)\.eq\('company_id', companyId\)\.maybeSingle\(\)/)
  assert.match(accessRoute, /'Cache-Control': 'private, no-store'/)
})
