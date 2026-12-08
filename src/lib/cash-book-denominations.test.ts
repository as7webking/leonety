import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript test runner requires the explicit source extension.
import { countCashDenominations, getCashDenominations, validateCashDenominationSnapshot } from './cash-book-denominations.ts'

test('EUR configuration contains banknotes and coins and computes exact minor-unit totals', () => {
  const config = getCashDenominations('eur')
  assert.ok(config)
  assert.ok(config.some((item) => item.kind === 'banknote'))
  assert.ok(config.some((item) => item.kind === 'coin'))
  const result = countCashDenominations('EUR', { '50000': '1', '2000': '2', '200': '3', '1': '4' })
  assert.equal(result.countedBalanceMinor, '54604')
  assert.equal(result.snapshot.denominations.find((item) => item.denominationMinor === '200')?.subtotalMinor, '600')
})

test('empty denominations are a valid zero count and missing quantities are zero', () => {
  assert.equal(countCashDenominations('EUR', {}).countedBalanceMinor, '0')
})

test('manual-only currencies do not receive invented denominations', () => {
  assert.equal(getCashDenominations('USD'), null)
  assert.throws(() => countCashDenominations('USD', {}), /unsupported_denomination_currency/)
})

test('quantities must be nonnegative whole numbers and totals stay within exact range', () => {
  assert.throws(() => countCashDenominations('EUR', { '100': '-1' }), /invalid_quantity/)
  assert.throws(() => countCashDenominations('EUR', { '100': '1.5' }), /invalid_quantity/)
  assert.throws(() => countCashDenominations('EUR', { '50000': '180143985094820' }), /count_too_large/)
  assert.throws(() => countCashDenominations('EUR', { '123': '1' }), /unknown_denomination/)
})

test('persisted snapshots are checked for currency, complete denominations and exact subtotals', () => {
  const count = countCashDenominations('EUR', { '200': '3' })
  assert.deepEqual(validateCashDenominationSnapshot(count.snapshot, 'EUR'), count)
  assert.throws(() => validateCashDenominationSnapshot(count.snapshot, 'USD'), /denomination_currency_mismatch/)
  assert.throws(() => validateCashDenominationSnapshot({ ...count.snapshot, denominations: count.snapshot.denominations.slice(1) }, 'EUR'), /incomplete_denomination_snapshot/)
  const tampered = structuredClone(count.snapshot)
  tampered.denominations[0].subtotalMinor = '999'
  assert.throws(() => validateCashDenominationSnapshot(tampered, 'EUR'), /invalid_denomination_subtotal/)
})
