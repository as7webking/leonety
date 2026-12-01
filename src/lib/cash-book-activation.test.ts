import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getCashBookActivationError } from './cash-book-activation.ts'

test('historical access may use an existing disabled activation without allowing writes', () => {
  assert.equal(getCashBookActivationError({ enabled: false }, true, false), null)
  assert.deepEqual(getCashBookActivationError({ enabled: false }, true, true), {
    error: 'addon_disabled', status: 403,
  })
})

test('writes fail closed when activation is missing, disabled, or unavailable', () => {
  assert.deepEqual(getCashBookActivationError(null, true, true), {
    error: 'addon_not_installed', status: 404,
  })
  assert.deepEqual(getCashBookActivationError(null, false, true), {
    error: 'addon_disabled', status: 403,
  })
  assert.equal(getCashBookActivationError({ enabled: true }, true, true), null)
})

test('every Kassenbuch mutation route requires an enabled workspace activation', () => {
  const routes = [
    '../app/api/kassenbuch/entries/route.ts',
    '../app/api/kassenbuch/corrections/route.ts',
    '../app/api/kassenbuch/registers/route.ts',
    '../app/api/kassenbuch/periods/route.ts',
    '../app/api/kassenbuch/reconciliations/route.ts',
    '../app/api/kassenbuch/reconciliation-adjustments/route.ts',
    '../app/api/kassenbuch/receipts/route.ts',
  ]

  for (const route of routes) {
    const source = readFileSync(new URL(route, import.meta.url), 'utf8')
    assert.match(source, /getCashBookRequestContext\((parsed|fields)\.data\.workspaceId, true, true\)/, route)
  }
})

test('ledger and receipt retrieval paths retain historical access while mutations are disabled', () => {
  const ledgerRead = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
  const receiptRead = readFileSync(new URL('../app/api/kassenbuch/receipts/[receiptId]/route.ts', import.meta.url), 'utf8')

  assert.match(ledgerRead, /getCashBookRequestContext\(parsed\.data\.workspaceId\)/)
  assert.match(receiptRead, /getCashBookRequestContext\(parsed\.data\.workspaceId, false\)/)
})
