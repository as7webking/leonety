import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { appendCashBookEntry, buildCashBookBalance, type CashBookEntry, type CashBookRegister } from './cash-book.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildCashBookOverview } from './cash-book-overview.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookWorkflowDictionaries } from './cash-book-workflow-i18n.ts'

const register: CashBookRegister = { id: 'register-eur', workspaceId: 'workspace-a', currency: 'EUR', active: true }

function makeEntry(id: string, date: string, overrides: Partial<CashBookEntry> = {}): CashBookEntry {
  return {
    id, registerId: register.id, workspaceId: register.workspaceId, kind: 'income', date,
    createdAt: `${date}T10:00:00.000Z`, createdBy: 'owner-a', currency: 'EUR',
    amountMinor: 1000, description: id, idempotencyKey: id, paymentMethod: 'cash', ...overrides,
  }
}

test('overview aggregates the full selected-register ledger, separates transfers and keeps current and period balances distinct', () => {
  let entries: CashBookEntry[] = []
  const add = (entry: CashBookEntry) => { entries = appendCashBookEntry(register, entries, entry) }
  add(makeEntry('opening', '2026-01-01', { kind: 'opening', amountMinor: 10_000, openingConfirmed: true, paymentMethod: null }))
  add(makeEntry('income', '2026-01-04', { amountMinor: 5_000 }))
  add(makeEntry('expense', '2026-01-05', { kind: 'expense', amountMinor: 1_500 }))
  add(makeEntry('expense-reversal', '2026-01-06', {
    kind: 'reversal', amountMinor: 1_500, reversesEntryId: 'expense', correctionReason: 'Receipt correction', paymentMethod: null,
  }))
  add(makeEntry('transfer-in', '2026-01-07', { amountMinor: 2_000, transferId: 'transfer-internal' }))
  add(makeEntry('transfer-out', '2026-01-08', { kind: 'expense', amountMinor: 500, transferId: 'transfer-outgoing' }))
  add(makeEntry('later-income', '2026-02-01', { amountMinor: 300 }))

  const overview = buildCashBookOverview(buildCashBookBalance(register, entries), entries, '2026-01-01', '2026-01-31')
  assert.equal(overview.openingBalanceMinor, '10000')
  assert.equal(overview.closingBalanceMinor, '16500')
  assert.equal(overview.currentBalanceMinor, '16800')
  assert.equal(overview.inflowTotalMinor, '6500')
  assert.equal(overview.outflowTotalMinor, '1500')
  assert.equal(overview.transferInTotalMinor, '2000')
  assert.equal(overview.transferOutTotalMinor, '500')
  assert.equal(overview.transactionCount, 5)
  assert.equal(overview.balanceHistory.at(-1)?.balanceMinor, '16500')
  assert.equal(overview.balanceHistory.some((point) => point.date === '2026-02-01'), false)
  assert.equal(entries.length, 7, 'summary calculation must not create ledger rows')
})

test('overview chart uses chronological daily balances and is bounded without changing totals', () => {
  let entries: CashBookEntry[] = []
  const add = (entry: CashBookEntry) => { entries = appendCashBookEntry(register, entries, entry) }
  add(makeEntry('opening', '2026-01-01', { kind: 'opening', amountMinor: 1, openingConfirmed: true, paymentMethod: null }))
  for (let day = 2; day <= 31; day += 1) {
    add(makeEntry(`daily-${day}`, `2026-01-${String(day).padStart(2, '0')}`))
  }
  const overview = buildCashBookOverview(buildCashBookBalance(register, entries), entries, '2026-01-01', '2026-01-31', 8)
  assert.equal(overview.balanceHistory.length, 8)
  assert.equal(overview.balanceHistory[0].date, '2026-01-01')
  assert.equal(overview.balanceHistory.at(-1)?.date, '2026-01-31')
  assert.equal(overview.transactionCount, 30)
  assert.equal(overview.closingBalanceMinor, '30001')
})

test('overview reuses complete selected-register data and localizes the whole internal dashboard', () => {
  const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
  const api = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
  assert.match(page, /buildCashBookOverview\(balance, domainEntries, fromDate, toDate\)/)
  assert.match(page, /href="#cash-book-posting"/)
  assert.match(page, /href="#cash-book-report-actions"/)
  assert.match(api, /\.eq\('register_id', parsed\.data\.registerId\)/)
  assert.match(api, /readAllPages/)
  assert.match(api, /\.range\(from, to\)/)

  const keys = [
    'cashBook.overviewTitle', 'cashBook.overviewInflows', 'cashBook.overviewOutflows',
    'cashBook.overviewTransactions', 'cashBook.overviewBalanceHistory',
    'cashBook.overviewLatestReconciliation', 'cashBook.overviewLatestClosing',
    'cashBook.overviewMissingReceipts', 'cashBook.overviewMissingReceiptsHint',
    'cashBook.overviewUnresolvedDiscrepancies', 'cashBook.overviewNoReconciliation',
    'cashBook.overviewNoClosing', 'cashBook.overviewNoDiscrepancies',
    'cashBook.overviewGoPosting', 'cashBook.overviewGoReports',
  ] as const
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    for (const key of keys) assert.ok(cashBookWorkflowDictionaries[locale][key], `${locale} missing ${key}`)
  }
})
