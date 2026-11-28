import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { formatCashBookAmount, parseCashBookAmount } from './cash-book-money.ts'

test('parses supported currency precision without floating-point conversion', () => {
  assert.equal(parseCashBookAmount('1234.56', 'EUR'), 123456)
  assert.equal(parseCashBookAmount('1234,56', 'EUR'), 123456)
  assert.equal(parseCashBookAmount('1234', 'JPY'), 1234)
  assert.throws(() => parseCashBookAmount('1.2', 'JPY'))
  assert.throws(() => parseCashBookAmount('1.234', 'EUR'))
})

test('formats integer minor units using locale and currency fraction digits', () => {
  assert.equal(formatCashBookAmount(123456, 'EUR', 'de-DE'), '1.234,56 €')
  assert.equal(formatCashBookAmount(1234, 'JPY', 'ja-JP'), '￥1,234')
  assert.equal(formatCashBookAmount(-123456, 'EUR', 'de-DE'), '-1.234,56 €')
})
