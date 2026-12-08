import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { appendCashBookEntry, buildCashBookBalance, type CashBookEntry, type CashBookRegister } from './cash-book.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildCashBookAnnualSummary, getCashBookAnnualRange } from './cash-book-controls.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookWorkflowDictionaries } from './cash-book-workflow-i18n.ts'

const register: CashBookRegister = { id: 'register', workspaceId: 'workspace', currency: 'EUR', active: true }
const postingMigration = readFileSync(new URL('../../supabase/migrations/20261201130000.sql', import.meta.url), 'utf8')
const closureMigration = readFileSync(new URL('../../supabase/migrations/20261201140000.sql', import.meta.url), 'utf8')
const transferTotalsMigration = readFileSync(new URL('../../supabase/migrations/20261207120000.sql', import.meta.url), 'utf8')

function entry(id: string, overrides: Partial<CashBookEntry>): CashBookEntry {
  return {
    id, registerId: register.id, workspaceId: register.workspaceId, kind: 'income',
    date: '2025-01-01', createdAt: `${overrides.date ?? '2025-01-01'}T09:00:00.000Z`,
    createdBy: 'owner', currency: 'EUR', amountMinor: 1000, description: id,
    idempotencyKey: id, paymentMethod: 'cash', ...overrides,
  }
}

test('annual report period supports a configurable start date, leap years, and current-year-to-date end', () => {
  assert.deepEqual(getCashBookAnnualRange('2024-02-29', '2025-06-01'), {
    start: '2024-02-29', end: '2025-02-28',
  })
  assert.deepEqual(getCashBookAnnualRange('2026-04-01', '2026-12-08'), {
    start: '2026-04-01', end: '2026-12-08',
  })
  assert.throws(() => getCashBookAnnualRange('2026-02-30', '2026-12-08'), /cash_book_period_invalid/)
  assert.throws(() => getCashBookAnnualRange('2027-01-01', '2026-12-08'), /cash_book_period_invalid/)
})

test('annual summaries carry forward exact balances and classify reversals and internal transfers separately', () => {
  let entries: CashBookEntry[] = []
  const add = (candidate: CashBookEntry) => { entries = appendCashBookEntry(register, entries, candidate) }
  add(entry('opening', {
    kind: 'opening', date: '2025-01-01', amountMinor: 10_000,
    openingConfirmed: true, paymentMethod: null,
  }))
  add(entry('income', { date: '2025-01-10', amountMinor: 5_000 }))
  add(entry('expense', { kind: 'expense', date: '2025-02-01', amountMinor: 2_000 }))
  add(entry('expense-reversal', {
    kind: 'reversal', date: '2025-02-03', amountMinor: 2_000,
    reversesEntryId: 'expense', correctionReason: 'Original receipt corrected', paymentMethod: null,
  }))
  add(entry('transfer-in', { date: '2025-03-01', amountMinor: 3_000, transferId: 'transfer-a' }))
  add(entry('transfer-out', { kind: 'expense', date: '2025-03-02', amountMinor: 1_000, transferId: 'transfer-b' }))

  const yearOne = buildCashBookAnnualSummary(buildCashBookBalance(register, entries), entries, '2025-01-01', '2025-01-01', '2026-12-08')
  assert.deepEqual(yearOne, {
    periodStart: '2025-01-01', periodEnd: '2025-12-31', openingBalanceMinor: '10000',
    incomeTotalMinor: '5000', expenseTotalMinor: '0', transferInTotalMinor: '3000',
    transferOutTotalMinor: '1000', closingBalanceMinor: '17000',
  })

  add(entry('next-year-income', { date: '2026-04-01', amountMinor: 700 }))
  const yearTwo = buildCashBookAnnualSummary(buildCashBookBalance(register, entries), entries, '2025-01-01', '2026-01-01', '2026-12-08')
  assert.equal(yearTwo.openingBalanceMinor, yearOne.closingBalanceMinor)
  assert.equal(yearTwo.closingBalanceMinor, '17700')
  assert.equal(entries.length, 7, 'reporting must not create artificial carry-forward ledger entries')
})

test('annual report and print remain a derived cash-book summary in every supported locale', () => {
  const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
  const print = readFileSync(new URL('../components/cash-book/cash-book-annual-summary-print-document.tsx', import.meta.url), 'utf8')
  assert.match(page, /buildCashBookAnnualSummary/)
  assert.match(page, /setPrintAnnualSummary\(true\)/)
  assert.match(print, /annualSummaryNotStatutory/)
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    for (const key of [
      'cashBook.annualSummary', 'cashBook.fiscalPeriodStart', 'cashBook.printAnnualSummary', 'cashBook.annualSummaryNotStatutory',
    ] as const) {
      assert.ok(cashBookWorkflowDictionaries[locale][key], `${locale} missing annual summary label ${key}`)
    }
  }
})

test('daily/monthly period snapshots are unique, immutable, serialized with postings, and include transfer totals', () => {
  assert.match(closureMigration, /period_type text not null check \(period_type in \('daily', 'monthly'\)\)/)
  assert.match(closureMigration, /unique \(company_id, register_id, period_type, period_start\)/)
  assert.match(closureMigration, /before update or delete on public\.cash_book_period_closures/)
  assert.match(closureMigration, /select r\.active, r\.closed_through_date[\s\S]*?for update/)
  assert.match(postingMigration, /select r\.closed_through_date[\s\S]*?for update/)
  assert.match(postingMigration, /closed periods can only advance and cannot be reopened/i)
  assert.match(postingMigration, /entry_date <= closed_through/)
  assert.match(transferTotalsMigration, /transfer_in_total_minor numeric not null/)
  assert.match(transferTotalsMigration, /closing_balance_minor::numeric = opening_balance_minor::numeric\s*\+ income_total_minor - expense_total_minor\s*\+ transfer_in_total_minor - transfer_out_total_minor/)
})
