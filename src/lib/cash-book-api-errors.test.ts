import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookWriteError } from './cash-book-api-errors.ts'

test('cash-book RPC failures map to safe client messages and useful HTTP status codes', () => {
  assert.deepEqual(cashBookWriteError({ code: '42501' }), { error: 'workspace_access_denied', status: 403 })
  assert.deepEqual(cashBookWriteError({ code: '42501', message: 'Addon entitlement selection required' }), { error: 'addon_entitlement_selection_required', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: '42501', message: 'Addon restricted by current entitlement' }), { error: 'addon_restricted_by_entitlement', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: '23514', message: 'Posting would create a negative balance' }), { error: 'cash_book_negative_balance', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: '23514', message: 'balance out-of-range' }), { error: 'cash_book_balance_out_of_range', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: '23514', message: 'entry date is before opening' }), { error: 'cash_book_invalid_date', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: '55000', message: 'entry is in a closed period' }), { error: 'cash_book_period_closed', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: '23505' }), { error: 'cash_book_conflict', status: 409 })
  assert.deepEqual(cashBookWriteError({ code: 'XX000' }), { error: 'cash_book_write_unavailable', status: 503 })
})
