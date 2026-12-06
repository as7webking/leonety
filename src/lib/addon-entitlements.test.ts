import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getAddonActivationKey, needsAddonEntitlementSelection, resolveOperationalAddonKeys } from './addon-entitlements.ts'

const activations = [
  { workspaceId: 'ws-a', addonId: 'cash-book' },
  { workspaceId: 'ws-b', addonId: 'mail' },
  { workspaceId: 'ws-a', addonId: 'analytics' },
]

test('upgrades restore all persisted activations without changing activation state', () => {
  const keys = resolveOperationalAddonKeys(activations, null, [])
  assert.equal(keys.size, 3)
  assert.equal(needsAddonEntitlementSelection(3, null), false)
  assert.equal(needsAddonEntitlementSelection(2, 2), false)
})

test('downgrades fail closed until the account owner explicitly chooses eligible activations', () => {
  assert.equal(needsAddonEntitlementSelection(3, 1), true)
  assert.deepEqual([...resolveOperationalAddonKeys(activations, 1, [])], [])
  assert.deepEqual([...resolveOperationalAddonKeys(activations, 1, [getAddonActivationKey(activations[1])])], ['ws-b:mail'])
})

test('stale choices cannot authorize deactivated or excess activations', () => {
  const keys = resolveOperationalAddonKeys(activations.slice(0, 2), 1, [
    getAddonActivationKey(activations[0]),
    getAddonActivationKey(activations[1]),
    'other:unknown',
  ])
  assert.deepEqual([...keys], [])
})

test('workspace identities are distinct even when the addon id is the same', () => {
  const keys = resolveOperationalAddonKeys([
    { workspaceId: 'ws-a', addonId: 'cash-book' },
    { workspaceId: 'ws-b', addonId: 'cash-book' },
  ], 1, [getAddonActivationKey({ workspaceId: 'ws-b', addonId: 'cash-book' })])
  assert.deepEqual([...keys], ['ws-b:cash-book'])
})
