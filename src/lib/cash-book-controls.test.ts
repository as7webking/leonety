import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildCashBookBalance, type CashBookEntry, type CashBookRegister } from './cash-book.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildCashBookPeriodSnapshot, calculateCashCountDifference, getCashBookDatePresetRange, getCashBookMonthRange } from './cash-book-controls.ts'

const register: CashBookRegister = { id: 'r', workspaceId: 'w', currency: 'EUR', active: true }
const entry = (overrides: Partial<CashBookEntry>): CashBookEntry => ({
  id: 'e', registerId: 'r', workspaceId: 'w', kind: 'income', date: '2026-03-01',
  createdAt: '2026-03-01T10:00:00Z', createdBy: 'u', currency: 'EUR', amountMinor: 10000,
  description: 'Cash movement', idempotencyKey: `key:${overrides.id ?? 'e'}`, paymentMethod: 'cash', ...overrides,
})

test('cash-count difference is exact, signed and bounded', () => {
  assert.equal(calculateCashCountDifference('1000000000000000', '999999999999999'), '-1')
  assert.equal(calculateCashCountDifference('100', '125'), '25')
  assert.throws(() => calculateCashCountDifference('9007199254740992', '1'), /out_of_range/)
})

test('daily workflow date presets return local date-only boundaries, including year rollover', () => {
  assert.deepEqual(getCashBookDatePresetRange('today', '2026-03-08'), { start: '2026-03-08', end: '2026-03-08' })
  assert.deepEqual(getCashBookDatePresetRange('current_month', '2026-03-08'), { start: '2026-03-01', end: '2026-03-08' })
  assert.deepEqual(getCashBookDatePresetRange('previous_month', '2026-03-08'), { start: '2026-02-01', end: '2026-02-28' })
  assert.deepEqual(getCashBookDatePresetRange('previous_month', '2026-01-03'), { start: '2025-12-01', end: '2025-12-31' })
  assert.throws(() => getCashBookDatePresetRange('today', '2026-02-30'), /period_invalid/)
})

test('monthly export range respects month length, leap years and invalid months', () => {
  assert.deepEqual(getCashBookMonthRange('2024-02'), { start: '2024-02-01', end: '2024-02-29' })
  assert.deepEqual(getCashBookMonthRange('2026-11'), { start: '2026-11-01', end: '2026-11-30' })
  assert.throws(() => getCashBookMonthRange('2026-13'), /invalid/)
})

test('period snapshots separate opening, net income, expenses and closing balances', () => {
  const rows = [
    entry({ id: 'open', kind: 'opening', date: '2026-03-01', amountMinor: 50000, openingConfirmed: true, paymentMethod: null }),
    entry({ id: 'income', date: '2026-03-03', amountMinor: 2000 }),
    entry({ id: 'expense', kind: 'expense', date: '2026-03-04', amountMinor: 500 }),
    entry({ id: 'next', date: '2026-04-02', amountMinor: 1000 }),
  ]
  const balance = buildCashBookBalance(register, rows)
  assert.deepEqual(buildCashBookPeriodSnapshot(balance, rows, '2026-03-01', '2026-03-01', '2026-03-31'), {
    openingBalanceMinor: '50000', incomeTotalMinor: '2000', expenseTotalMinor: '500', transferInTotalMinor: '0', transferOutTotalMinor: '0', closingBalanceMinor: '51500',
  })
  assert.deepEqual(buildCashBookPeriodSnapshot(balance, rows, '2026-03-01', '2026-04-01', '2026-04-30'), {
    openingBalanceMinor: '51500', incomeTotalMinor: '1000', expenseTotalMinor: '0', transferInTotalMinor: '0', transferOutTotalMinor: '0', closingBalanceMinor: '52500',
  })
})

test('a first monthly period may contain a mid-month confirmed register opening', () => {
  const rows = [
    entry({ id: 'open', kind: 'opening', date: '2026-03-15', amountMinor: 10000, openingConfirmed: true, paymentMethod: null }),
    entry({ id: 'income', date: '2026-03-20', amountMinor: 500 }),
  ]
  const balance = buildCashBookBalance(register, rows)
  assert.deepEqual(buildCashBookPeriodSnapshot(balance, rows, '2026-03-15', '2026-03-01', '2026-03-31'), {
    openingBalanceMinor: '10000', incomeTotalMinor: '500', expenseTotalMinor: '0', transferInTotalMinor: '0', transferOutTotalMinor: '0', closingBalanceMinor: '10500',
  })
})

test('reversals adjust the original income or expense bucket without changing history', () => {
  const original = entry({ id: 'income', date: '2026-03-02', amountMinor: 900 })
  const reversal = entry({ id: 'reversal', kind: 'reversal', date: '2026-03-04', amountMinor: 900, reversesEntryId: original.id, correctionReason: 'Correction' })
  const replacement = entry({ id: 'replacement', kind: 'expense', date: '2026-03-04', amountMinor: 100, idempotencyKey: 'replacement' })
  const rows = [
    entry({ id: 'open', kind: 'opening', date: '2026-03-01', amountMinor: 10000, openingConfirmed: true, paymentMethod: null }),
    original,
    reversal,
    replacement,
  ]
  const balance = buildCashBookBalance(register, rows)
  assert.deepEqual(buildCashBookPeriodSnapshot(balance, rows, '2026-03-01', '2026-03-01', '2026-03-31'), {
    openingBalanceMinor: '10000', incomeTotalMinor: '0', expenseTotalMinor: '100', transferInTotalMinor: '0', transferOutTotalMinor: '0', closingBalanceMinor: '9900',
  })
})

test('internal transfers stay out of income and expense totals while reconciling the register balance', () => {
  const rows = [
    entry({ id: 'open', kind: 'opening', date: '2026-03-01', amountMinor: 10000, openingConfirmed: true, paymentMethod: null }),
    entry({ id: 'transfer-out', kind: 'expense', date: '2026-03-05', amountMinor: 2500, transferId: 'transfer-1' }),
    entry({ id: 'transfer-in', kind: 'income', date: '2026-03-05', amountMinor: 2500, transferId: 'transfer-2' }),
    entry({ id: 'income', kind: 'income', date: '2026-03-06', amountMinor: 500 }),
  ]
  const balance = buildCashBookBalance(register, rows)
  assert.deepEqual(buildCashBookPeriodSnapshot(balance, rows, '2026-03-01', '2026-03-01', '2026-03-31'), {
    openingBalanceMinor: '10000', incomeTotalMinor: '500', expenseTotalMinor: '0',
    transferInTotalMinor: '2500', transferOutTotalMinor: '2500', closingBalanceMinor: '10500',
  })
})
