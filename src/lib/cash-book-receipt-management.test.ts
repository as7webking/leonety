import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261207150000.sql', import.meta.url), 'utf8')
const upload = readFileSync(new URL('../app/api/kassenbuch/receipts/route.ts', import.meta.url), 'utf8')
const read = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const print = readFileSync(new URL('../components/cash-book/cash-book-print-document.tsx', import.meta.url), 'utf8')
const csv = readFileSync(new URL('./cash-book-export.ts', import.meta.url), 'utf8')
const locales = readFileSync(new URL('./cash-book-receipt-i18n.ts', import.meta.url), 'utf8')

test('receipt migration expands the existing private store without replacing its history', () => {
  assert.match(migration, /^-- PREPARED:/)
  assert.match(migration, /cash_book_receipt_attachments_one_per_entry/)
  assert.match(migration, /drop constraint cash_book_receipt_attachments_one_per_entry/)
  assert.match(migration, /cash_book_receipt_details/)
  assert.match(migration, /receipt_date date not null/)
  assert.match(migration, /external_receipt_number text/)
  assert.match(migration, /receipt_description text not null/)
  assert.match(migration, /cash_book_attach_receipt_v1\(/)
  assert.doesNotMatch(migration, /delete from public\.cash_book_receipt_attachments/i)
  assert.doesNotMatch(migration, /create\s+table\s+if\s+not\s+exists/i)
})

test('replacement links are scoped to one original posting and retain append-only history', () => {
  assert.match(migration, /foreign key \(company_id, register_id, entry_id, supersedes_receipt_id\)/)
  assert.match(migration, /cash_book_receipt_details_one_replacement/)
  assert.match(migration, /before update or delete on public\.cash_book_receipt_details/)
  assert.match(migration, /already superseded/)
  assert.match(migration, /cash_book_assert_access\(p_company_id, true\)/)
})

test('receipt details use workspace-scoped reads and server-only writes', () => {
  assert.match(migration, /cash_book_can_read_v1\(company_id\)/)
  assert.match(migration, /revoke all on table public\.cash_book_receipt_details from public, anon, authenticated, service_role/)
  assert.match(migration, /grant select on table public\.cash_book_receipt_details to authenticated/)
  assert.match(migration, /grant execute on function public\.cash_book_attach_receipt_v2[\s\S]*?to authenticated/)
})

test('upload validates receipt metadata and calls the authorized v2 storage RPC', () => {
  assert.match(upload, /receiptDate: z\.string\(\)\.refine\(isCalendarDate\)/)
  assert.match(upload, /externalReceiptNumber: z\.string\(\)/)
  assert.match(upload, /receiptDescription: z\.string\(\)/)
  assert.match(upload, /getCashBookRequestContext\(fields\.data\.workspaceId, true, true\)/)
  assert.match(upload, /cash_book_attach_receipt_v2/)
  assert.match(upload, /detectCashBookReceiptMime\(bytes\)/)
  assert.match(upload, /upsert: false/)
})

test('authorized history includes receipt metadata and supports searching, multiple files and superseding', () => {
  assert.match(read, /from\('cash_book_receipt_details'\)/)
  assert.match(read, /receiptDetailsAvailable/)
  assert.match(page, /receipt\.original_filename/)
  assert.match(page, /receipt\.external_receipt_number/)
  assert.match(page, /receipt\.receipt_description/)
  assert.match(page, /name="files" type="file" multiple/)
  assert.match(page, /name="supersedesReceiptId"/)
  assert.match(page, /name="changeReason"/)
  assert.match(page, /receiptMissing/)
  assert.match(page, /receipt\.original_filename, receipt\.receipt_date, receipt\.external_receipt_number/)
})

test('internal posting UUID and document references appear separately in print and CSV', () => {
  assert.match(page, /internalPostingReference/)
  assert.match(print, /internalPostingReference/)
  assert.match(print, /externalReceiptNumber/)
  assert.match(csv, /labels\.postingReference/)
  assert.match(csv, /row\.id/)
  assert.match(csv, /receipt\.externalReceiptNumber/)
})

test('receipt workflow and replacement labels are covered in all seven locales', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = locales.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of [
      'internalPostingReference', 'receiptDate', 'externalReceiptNumber', 'receiptDescription',
      'receiptChangeReason', 'replacesReceipt', 'receiptReplacedBy', 'receiptMissing', 'receiptAddition',
      'receiptPrivateHint', 'csvPostingReference', 'csvReceiptDate', 'csvExternalReceiptNumber',
    ]) assert.ok(block.includes(`cashBook.${key}`), `${locale} missing cashBook.${key}`)
  }
})
