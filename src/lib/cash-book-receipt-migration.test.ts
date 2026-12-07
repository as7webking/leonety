import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261201150000.sql', import.meta.url), 'utf8')
const uploadApi = readFileSync(new URL('../app/api/kassenbuch/receipts/route.ts', import.meta.url), 'utf8')
const readApi = readFileSync(new URL('../app/api/kassenbuch/receipts/[receiptId]/route.ts', import.meta.url), 'utf8')

test('receipt migration uses a private bucket and blocks direct user Storage access only for that bucket', () => {
  assert.match(migration, /^-- PREPARED:/)
  assert.match(migration, /'cash-book-receipts', 'cash-book-receipts', false, 10485760/)
  assert.match(migration, /allowed_mime_types/)
  assert.match(migration, /create policy cash_book_receipts_no_direct_user_access\s+on storage\.objects as restrictive for all to anon, authenticated/i)
  assert.match(migration, /using \(bucket_id <> 'cash-book-receipts'\)/)
  assert.match(migration, /with check \(bucket_id <> 'cash-book-receipts'\)/)
  assert.doesNotMatch(migration, /create\s+table\s+if\s+not\s+exists/i)
})

test('receipt metadata is workspace scoped, one-per-entry, read-only and immutable', () => {
  assert.match(migration, /cash_book_can_read_v1\(company_id\)/)
  assert.doesNotMatch(migration, /using \(public\.cash_book_assert_access\(company_id, false\)\)/)
  assert.match(migration, /unique \(company_id, register_id, entry_id\)/)
  assert.match(migration, /before update or delete on public\.cash_book_receipt_attachments/)
  assert.match(migration, /grant select on table public\.cash_book_receipt_attachments to authenticated/)
  assert.match(migration, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(migration, /storage\.objects o where o\.bucket_id = 'cash-book-receipts'/)
})

test('receipt routes authenticate workspace access, validate bytes and use short signed links', () => {
  assert.match(uploadApi, /getCashBookRequestContext\(fields\.data\.workspaceId, true, true\)/)
  assert.match(uploadApi, /detectCashBookReceiptMime\(bytes\)/)
  assert.match(uploadApi, /upsert: false/)
  assert.match(uploadApi, /cash_book_attach_receipt_v2/)
  const receiptExtension = readFileSync(new URL('../../supabase/migrations/20261207150000.sql', import.meta.url), 'utf8')
  assert.match(receiptExtension, /from public\.cash_book_attach_receipt_v1\(/)
  assert.match(readApi, /getCashBookRequestContext\(parsed\.data\.workspaceId, false\)/)
  assert.match(readApi, /createSignedUrl\(receipt\.storage_path, 60/)
  assert.doesNotMatch(readApi, /DELETE|storage\.remove/)
})
