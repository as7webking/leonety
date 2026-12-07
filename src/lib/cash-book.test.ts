import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { appendCashBookEntry, buildCashBookBalance, cashBookMovementDefinitions, CashBookDomainError, getCashBookPeriodBalance, type CashBookEntry, type CashBookRegister, type CashBookMovementType } from './cash-book.ts'

const register: CashBookRegister = {
  id: 'register-1',
  workspaceId: 'workspace-1',
  currency: 'EUR',
  active: true,
}

function entry(overrides: Partial<CashBookEntry> = {}): CashBookEntry {
  return {
    id: 'entry-1',
    registerId: register.id,
    workspaceId: register.workspaceId,
    kind: 'income',
    date: '2026-11-20',
    createdAt: '2026-11-20T10:00:00.000Z',
    createdBy: 'user-1',
    currency: 'EUR',
    amountMinor: 1250,
    description: 'Cash sale',
    idempotencyKey: 'request-1',
    paymentMethod: 'cash',
    ...overrides,
  }
}

function opened(amountMinor = 0) {
  return appendCashBookEntry(register, [], entry({
    id: 'opening', kind: 'opening', date: '2026-11-01', createdAt: '2026-11-01T08:00:00.000Z',
    amountMinor, paymentMethod: null, openingConfirmed: true, idempotencyKey: 'opening',
  }))
}

function assertDomainError(code: string, action: () => unknown) {
  assert.throws(action, (error) => error instanceof CashBookDomainError && error.code === code)
}

test('accepts explicitly classified cash and rejects missing, unknown or non-cash methods', () => {
  assert.equal(appendCashBookEntry(register, opened(), entry()).length, 2)
  for (const paymentMethod of [null, undefined, 'card', 'bank_transfer', 'unknown']) {
    assertDomainError('cash_not_confirmed', () => appendCashBookEntry(register, opened(), entry({ paymentMethod })))
  }
})

test('requires a confirmed opening entry before any cash movement', () => {
  assertDomainError('opening_required', () => appendCashBookEntry(register, [], entry()))
  assert.equal(buildCashBookBalance(register, [entry()]).closingBalanceMinor, 1250)
})

test('requires an explicitly confirmed opening balance and only permits it as the first posting', () => {
  assertDomainError('opening_not_confirmed', () => appendCashBookEntry(register, [], entry({
    kind: 'opening', paymentMethod: null, openingConfirmed: false, amountMinor: 0,
  })))

  const opening = entry({
    kind: 'opening', paymentMethod: null, openingConfirmed: true, amountMinor: 10000,
    idempotencyKey: 'opening-1',
  })
  const withOpening = appendCashBookEntry(register, [], opening)
  assertDomainError('opening_not_first', () => appendCashBookEntry(register, withOpening, entry({ id: 'later-opening', kind: 'opening', openingConfirmed: true })))
})

test('calculates stable chronological balances in integer minor units', () => {
  const opening = entry({
    id: 'opening', kind: 'opening', amountMinor: 10000, paymentMethod: null,
    openingConfirmed: true, date: '2026-11-01', createdAt: '2026-11-01T08:00:00.000Z',
    idempotencyKey: 'opening',
  })
  const income = entry({
    id: 'income', amountMinor: 505, date: '2026-11-03', createdAt: '2026-11-03T10:00:00.000Z',
    idempotencyKey: 'income',
  })
  const expense = entry({
    id: 'expense', kind: 'expense', amountMinor: 1200, date: '2026-11-03',
    createdAt: '2026-11-03T11:00:00.000Z', idempotencyKey: 'expense',
  })

  const result = buildCashBookBalance(register, [expense, income, opening])
  assert.deepEqual(result.rows.map((row) => row.entry.id), ['opening', 'income', 'expense'])
  assert.deepEqual(result.rows.map((row) => row.balanceMinor), [10000, 10505, 9305])
  assert.equal(result.closingBalanceMinor, 9305)
})

test('period opening and closing balances include entries before and within inclusive dates', () => {
  const opening = entry({
    id: 'opening', kind: 'opening', amountMinor: 10000, paymentMethod: null,
    openingConfirmed: true, idempotencyKey: 'opening', date: '2026-11-01',
  })
  const before = entry({ id: 'before', idempotencyKey: 'before', amountMinor: 2000, date: '2026-11-05' })
  const inside = entry({ id: 'inside', idempotencyKey: 'inside', amountMinor: 500, date: '2026-11-10' })
  const after = entry({ id: 'after', idempotencyKey: 'after', amountMinor: 900, date: '2026-11-21' })
  const balance = buildCashBookBalance(register, [after, inside, opening, before])
  assert.deepEqual(getCashBookPeriodBalance(balance, '2026-11-10', '2026-11-20'), {
    openingBalanceMinor: 12000,
    closingBalanceMinor: 12500,
  })
  assert.throws(() => getCashBookPeriodBalance(balance, '2026-11-21', '2026-11-20'))
})

test('uses exact integer accumulation and rejects balances outside the safe display range', () => {
  const opening = entry({
    id: 'opening', kind: 'opening', amountMinor: Number.MAX_SAFE_INTEGER,
    paymentMethod: null, openingConfirmed: true, idempotencyKey: 'opening', date: '2026-11-01',
  })
  const extra = entry({ id: 'extra', idempotencyKey: 'extra', amountMinor: 1, date: '2026-11-02' })
  assertDomainError('balance_out_of_range', () => buildCashBookBalance(register, [opening, extra]))
})

test('detects negative chronological balances and rejects a posting that creates one', () => {
  const expense = entry({ kind: 'expense', paymentMethod: 'cash', amountMinor: 500, idempotencyKey: 'expense' })
  const startingEntries = opened()
  assert.deepEqual(buildCashBookBalance(register, [...startingEntries, expense]).negativeBalanceEntryIds, ['entry-1'])
  assertDomainError('negative_balance', () => appendCashBookEntry(register, startingEntries, expense))
})

test('keeps register balances and currencies isolated', () => {
  const secondRegister: CashBookRegister = { id: 'register-2', workspaceId: register.workspaceId, currency: 'USD', active: true }
  const eurIncome = entry({ id: 'eur', idempotencyKey: 'eur', amountMinor: 2500 })
  const usdIncome: CashBookEntry = {
    ...eurIncome, id: 'usd', idempotencyKey: 'usd', registerId: secondRegister.id,
    currency: 'USD', amountMinor: 5000,
  }

  const eurOpening = opened()
  const usdOpening: CashBookEntry = { ...eurOpening[0], id: 'usd-opening', idempotencyKey: 'usd-opening', registerId: secondRegister.id, currency: 'USD' }
  assert.equal(buildCashBookBalance(register, [...eurOpening, eurIncome]).closingBalanceMinor, 2500)
  assert.equal(buildCashBookBalance(secondRegister, [usdOpening, usdIncome]).closingBalanceMinor, 5000)
  assertDomainError('workspace_mismatch', () => buildCashBookBalance(register, [usdIncome]))
})

test('corrections preserve the original and require a full linked reversal plus replacement', () => {
  const opening = entry({ id: 'opening', kind: 'opening', amountMinor: 10000, paymentMethod: null, openingConfirmed: true, idempotencyKey: 'opening', date: '2026-11-01', createdAt: '2026-11-01T08:00:00.000Z' })
  const original = entry({ kind: 'expense', amountMinor: 5000, id: 'original', idempotencyKey: 'original' })
  const reversal = entry({
    kind: 'reversal', id: 'reversal', idempotencyKey: 'reversal', paymentMethod: null,
    amountMinor: 5000, reversesEntryId: 'original', correctionReason: 'Corrected amount',
    createdAt: '2026-11-20T11:00:00.000Z',
  })
  const replacement = entry({
    kind: 'expense', id: 'replacement', idempotencyKey: 'replacement', amountMinor: 6000,
    createdAt: '2026-11-20T12:00:00.000Z', sourceKey: 'expense:replacement-source',
  })
  const result = buildCashBookBalance(register, [replacement, reversal, original, opening])

  assert.equal(result.closingBalanceMinor, 4000)
  assert.equal(result.rows.find((row) => row.entry.id === 'original')?.signedAmountMinor, -5000)
  assert.equal(result.rows.find((row) => row.entry.id === 'reversal')?.signedAmountMinor, 5000)
  assert.throws(() => appendCashBookEntry(register, [original], { ...reversal, amountMinor: 3000 }))
  assertDomainError('already_reversed', () => appendCashBookEntry(register, [original, reversal], {
    ...reversal, id: 'second-reversal', idempotencyKey: 'second-reversal',
  }))
  assertDomainError('invalid_reversal_target', () => appendCashBookEntry(register, [opening], {
    ...reversal, id: 'opening-reversal', idempotencyKey: 'opening-reversal', reversesEntryId: 'opening',
  }))
})

test('rejects duplicate source postings and makes exact retries idempotent', () => {
  const first = entry({ sourceKey: 'invoice_payment:payment-1' })
  const saved = appendCashBookEntry(register, opened(), first)
  assert.deepEqual(appendCashBookEntry(register, saved, { ...first, createdAt: '2026-11-20T10:05:00.000Z' }), saved)
  assertDomainError('idempotency_conflict', () => appendCashBookEntry(register, saved, { ...first, amountMinor: 2000 }))
  assertDomainError('duplicate_source', () => appendCashBookEntry(register, saved, {
    ...first, id: 'duplicate-source', idempotencyKey: 'different-request',
  }))
})

test('preserves optional receipt references and treats them as part of an idempotent request', () => {
  const withReceipt = entry({ receiptReference: 'Beleg-17' })
  const saved = appendCashBookEntry(register, opened(), withReceipt)
  assert.equal(saved.at(-1)?.receiptReference, 'Beleg-17')
  assertDomainError('idempotency_conflict', () => appendCashBookEntry(register, saved, {
    ...withReceipt, receiptReference: 'Beleg-18',
  }))
})

test('preserves a separate receipt number as part of the idempotent posting identity', () => {
  const withNumber = entry({ receiptNumber: 'R-204' })
  const ledger = appendCashBookEntry(register, opened(), withNumber)
  assert.equal(ledger.at(-1)?.receiptNumber, 'R-204')
  assertDomainError('idempotency_conflict', () => appendCashBookEntry(register, ledger, {
    ...withNumber, receiptNumber: 'R-205',
  }))
})

test('rejects cross-workspace entries and reversal targets', () => {
  assertDomainError('workspace_mismatch', () => appendCashBookEntry(register, [], entry({ workspaceId: 'other-workspace' })))
  assertDomainError('workspace_mismatch', () => appendCashBookEntry(register, [entry({ workspaceId: 'other-workspace' })], entry({ id: 'new-entry', idempotencyKey: 'new-entry' })))
  assertDomainError('workspace_mismatch', () => buildCashBookBalance(register, [entry({ workspaceId: 'other-workspace' })]))

  const otherRegister = { ...register, id: 'register-2' }
  const original = entry({ registerId: otherRegister.id, id: 'foreign', idempotencyKey: 'foreign' })
  const reversal = entry({ kind: 'reversal', paymentMethod: null, reversesEntryId: 'foreign', correctionReason: 'Wrong register' })
  assertDomainError('workspace_mismatch', () => appendCashBookEntry(register, [original], reversal))
})

test('rejects currency mismatch instead of converting or changing the source value', () => {
  const foreign = entry({ currency: 'USD', amountMinor: 10000 })
  assertDomainError('currency_mismatch', () => appendCashBookEntry(register, [], foreign))
  assert.equal(foreign.amountMinor, 10000)
  assert.equal(foreign.currency, 'USD')
})

test('allows reading a closed register but prevents adding new entries to it', () => {
  const closedRegister = { ...register, active: false }
  const opening = opened()
  const existing = entry()
  const ledger = appendCashBookEntry(register, opening, existing)
  assert.equal(buildCashBookBalance(closedRegister, ledger).closingBalanceMinor, 1250)
  assert.deepEqual(appendCashBookEntry(closedRegister, ledger, existing), ledger)
  assertDomainError('register_inactive', () => appendCashBookEntry(closedRegister, [], entry({ id: 'new-entry' })))
})

test('defines stable movement identifiers with cash direction and neutral reporting classes', () => {
  const expected: Record<CashBookMovementType, { direction: -1 | 0 | 1; reportingClass: string }> = {
    opening_balance: { direction: 1, reportingClass: 'opening_balance' },
    cash_income: { direction: 1, reportingClass: 'cash_income_not_tax_classified' },
    cash_expense: { direction: -1, reportingClass: 'cash_expense_not_tax_classified' },
    owner_contribution: { direction: 1, reportingClass: 'owner_equity_movement' },
    owner_withdrawal: { direction: -1, reportingClass: 'owner_equity_movement' },
    cash_to_bank: { direction: -1, reportingClass: 'internal_cash_transfer' },
    cash_from_bank: { direction: 1, reportingClass: 'internal_cash_transfer' },
    cash_discrepancy_increase: { direction: 1, reportingClass: 'cash_discrepancy' },
    cash_discrepancy_decrease: { direction: -1, reportingClass: 'cash_discrepancy' },
    reversal: { direction: 0, reportingClass: 'reversal' },
  }
  assert.deepEqual(Object.keys(cashBookMovementDefinitions).sort(), Object.keys(expected).sort())
  for (const [type, definition] of Object.entries(expected)) {
    assert.equal(cashBookMovementDefinitions[type as CashBookMovementType].direction, definition.direction)
    assert.equal(cashBookMovementDefinitions[type as CashBookMovementType].reportingClass, definition.reportingClass)
  }
  assert.equal(cashBookMovementDefinitions.cash_income.reportingClass.includes('tax'), true)
  assert.equal(cashBookMovementDefinitions.cash_expense.reportingClass.includes('tax'), true)
})

test('requires a receipt reference for bank movements and blocks types pending database/accounting approval', () => {
  const opening = opened()
  assertDomainError('movement_type_not_enabled', () => appendCashBookEntry(register, opening, entry({
    id: 'deposit', idempotencyKey: 'deposit', kind: 'expense', movementType: 'cash_to_bank',
    description: 'Cash deposit', receiptReference: 'bank-ref-1',
  })))
  assertDomainError('owner_movement_review_required', () => appendCashBookEntry(register, opening, entry({
    id: 'owner-in', idempotencyKey: 'owner-in', movementType: 'owner_contribution',
  })))
  assert.equal(cashBookMovementDefinitions.cash_to_bank.receiptReference, 'required')
  assert.equal(cashBookMovementDefinitions.cash_from_bank.receiptReference, 'required')
  assert.equal(cashBookMovementDefinitions.owner_contribution.entityRestriction, 'professional_review_required')
  assert.equal(cashBookMovementDefinitions.owner_withdrawal.enabledForPosting, false)
})

test('keeps ordinary cash income separate from tax and financial reporting treatment', () => {
  const saved = appendCashBookEntry(register, opened(), entry({ movementType: 'cash_income' }))
  assert.equal(buildCashBookBalance(register, saved).closingBalanceMinor, 1250)
  assert.equal(cashBookMovementDefinitions.cash_income.enabledForPosting, true)
  assert.equal(cashBookMovementDefinitions.cash_expense.enabledForPosting, true)
})
