import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildCashBookCsv, buildCashBookReceiptIndexCsv, sanitizeCashBookCsvText } from './cash-book-export.ts'
import type { CashBookPrintModel } from './cash-book-print.ts'

const labels = Object.fromEntries([
  'company register currency periodStart periodEnd openingBalance totalIncome totalExpenses totalTransferIn totalTransferOut closingBalance income expenses date balance text receiptNumber receiptReference correctionReference correctionReason postingReference receiptDate externalReceiptNumber receiptDescription replacesReceipt receiptChangeReason attachments postingTimestamp classification registerIdentifier transferReference receiptStatus receiptStatusPresent receiptStatusMissing',
].join(' ').split(' ').map((key) => [key, key])) as unknown as Parameters<typeof buildCashBookCsv>[1]

const model: CashBookPrintModel = {
  workspaceName: 'Safe workspace', registerName: 'Front desk', currency: 'EUR',
  periodStart: '2026-01-01', periodEnd: '2026-01-31', openingBalanceMinor: 12345,
  incomeTotalMinor: '2500', expenseTotalMinor: '100', transferInTotalMinor: '4500', transferOutTotalMinor: '200', closingBalanceMinor: 14745,
  rows: [
    { id: '1', date: '2026-01-03', createdAt: '2026-01-03T11:30:00Z', kind: 'income', currency: 'EUR', registerId: 'reg-1', transferId: null, incomeMinor: 2500, expenseMinor: null, balanceMinor: 14845, text: '=HYPERLINK("https://x")', receiptNumber: null, receiptReference: 'ref', correctionReference: null, correctionReason: null, receiptAttachments: ['receipt.pdf'], receiptDocuments: [{ filename: 'receipt.pdf', receiptDate: '2026-01-03', externalReceiptNumber: 'EXT-1', description: 'Sale receipt', supersedesReceiptId: null, changeReason: null }] },
    { id: '2', date: '2026-01-04', createdAt: '2026-01-04T11:30:00Z', kind: 'expense', currency: 'EUR', registerId: 'reg-1', transferId: 'transfer-2', incomeMinor: null, expenseMinor: 100, balanceMinor: 14745, text: 'Cash expense', receiptNumber: null, receiptReference: null, correctionReference: 'entry-1', correctionReason: 'Correction', receiptAttachments: [], receiptDocuments: [] },
  ],
}

test('CSV exports report metadata and every row in the selected-period model', () => {
  const csv = buildCashBookCsv(model, labels)
  assert.match(csv, /^\ufeffcompany,Safe workspace/)
  assert.match(csv, /openingBalance,123\.45/)
  assert.match(csv, /totalExpenses,1\.00/)
  assert.match(csv, /totalTransferIn,45\.00/)
  assert.match(csv, /totalTransferOut,2\.00/)
  assert.ok(csv.includes('postingReference,postingTimestamp,classification,currency,registerIdentifier,transferReference'))
  assert.ok(csv.includes('1,2026-01-03T11:30:00Z,income,EUR,reg-1,'))
  assert.ok(csv.includes('transfer-2'))
  assert.match(csv, /receipt\.pdf/)
  assert.match(csv, /,2026-01-03,EXT-1,Sale receipt/)
  assert.match(csv, /entry-1/)
  assert.equal((csv.match(/2026-01-0[34]/g) ?? []).length, 5)
})

test('CSV text fields are protected against spreadsheet formulas while numeric negatives stay numeric', () => {
  const csv = buildCashBookCsv(model, labels)
  assert.ok(csv.includes("\"'=HYPERLINK"))
  assert.match(csv, /,1\.00\r\n/)
  assert.equal(sanitizeCashBookCsvText('\t=2+2'), "'\t=2+2")
  assert.equal(sanitizeCashBookCsvText('-text'), "'-text")
  const hostileMetadata = buildCashBookCsv({ ...model, workspaceName: '=Company', registerName: '@Front desk' }, labels)
  assert.ok(hostileMetadata.includes("company,'=Company"))
  assert.ok(hostileMetadata.includes("register,'@Front desk"))
})

test('German CSV format uses semicolon separators and exact decimal commas', () => {
  const csv = buildCashBookCsv(model, labels, { delimiter: ';', decimalSeparator: ',' })
  assert.match(csv, /openingBalance;123,45/)
  assert.match(csv, /2026-01-03;148,45/)
  assert.ok(csv.includes("\"'=HYPERLINK(\"\"https://x\"\")\""))
  assert.throws(() => buildCashBookCsv(model, labels, { delimiter: ',', decimalSeparator: ',' }), /ambiguous/)
})

test('receipt index includes referenced and missing-receipt rows with safe references', () => {
  const csv = buildCashBookReceiptIndexCsv(model, labels, { delimiter: ';' })
  assert.match(csv, /registerIdentifier;postingReference;date/)
  assert.match(csv, /receiptStatusPresent/)
  assert.match(csv, /receiptStatusMissing/)
  assert.match(csv, /transfer-2/)
})

test('accountant exports use full register-scoped server reads and are independent of visible table pagination', () => {
  const route = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
  const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
  for (const table of [
    'cash_book_entries', 'cash_book_reconciliations', 'cash_book_reconciliation_adjustments',
    'cash_book_period_closures', 'cash_book_receipt_attachments', 'cash_book_receipt_details', 'cash_book_transfers',
  ]) {
    assert.ok(route.includes("from('" + table + "')"), 'missing scoped read for ' + table)
  }
  assert.equal((route.match(/readAllPages/g) ?? []).length >= 7, true)
  assert.match(route, /\.eq\('company_id', parsed\.data\.workspaceId\)/)
  assert.match(route, /\.eq\('register_id', parsed\.data\.registerId\)/)
  assert.match(page, /buildCashBookPrintModel\(\{\s*balance,/)
  assert.match(page, /exportWholeRegisterCsv/)
  assert.match(page, /exportMonthCsv/)
  assert.match(page, /exportAnnualCsv/)
  assert.match(page, /buildCashBookReceiptIndexCsv/)
})
