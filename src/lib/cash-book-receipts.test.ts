import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { CASH_BOOK_RECEIPT_MAX_BYTES, CASH_BOOK_RECEIPT_TYPES, detectCashBookReceiptMime, isCashBookReceiptMigrationError, sanitizeCashBookReceiptFilename } from './cash-book-receipts.ts'

test('receipt MIME is detected from PDF and supported image signatures', () => {
  assert.equal(detectCashBookReceiptMime(new TextEncoder().encode('%PDF-1.7')), 'application/pdf')
  assert.equal(detectCashBookReceiptMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(detectCashBookReceiptMime(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png')
  assert.equal(detectCashBookReceiptMime(new TextEncoder().encode('RIFF0000WEBP')), 'image/webp')
  assert.equal(detectCashBookReceiptMime(new TextEncoder().encode('<svg/>')), null)
  assert.equal(CASH_BOOK_RECEIPT_TYPES.length, 4)
  assert.equal(CASH_BOOK_RECEIPT_MAX_BYTES, 10 * 1024 * 1024)
})

test('receipt filenames are reduced to safe bounded storage names', () => {
  assert.equal(sanitizeCashBookReceiptFilename('../../My Beleg.pdf'), 'My-Beleg.pdf')
  assert.equal(sanitizeCashBookReceiptFilename('...'), 'receipt')
  assert.ok(sanitizeCashBookReceiptFilename(`${'x'.repeat(140)}.pdf`).length <= 120)
})

test('only missing receipt schema/RPC errors are reported as migration required', () => {
  assert.equal(isCashBookReceiptMigrationError({ code: '42P01' }), true)
  assert.equal(isCashBookReceiptMigrationError({ code: 'PGRST205' }), true)
  assert.equal(isCashBookReceiptMigrationError({ code: 'PGRST202' }), true)
  assert.equal(isCashBookReceiptMigrationError({ code: 'P0001' }), false)
})
