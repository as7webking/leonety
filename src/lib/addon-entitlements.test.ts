import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getStandardAddonActivationLimit } from './billing/plans.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { countActiveStandardAddons, getAddonActivationKey, getEligibleStandardAddonIds, needsAddonEntitlementSelection, passesAddonSlotSelection, resolveOperationalAddonKeys } from './addon-entitlements.ts'

const activationRoute = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
const selectionRoute = readFileSync(new URL('../app/api/addons/operational-selection/route.ts', import.meta.url), 'utf8')
const cashBookServer = readFileSync(new URL('./cash-book-server.ts', import.meta.url), 'utf8')
const productionRegistry = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')

const testRegistry = [
  { id: 'kassenbuch-de', status: 'available', route: '/kassenbuch', countsTowardActivationLimit: true },
  { id: 'fixture-extra', status: 'available', route: '/fixture-extra', countsTowardActivationLimit: true },
  { id: 'fixture-planned', status: 'planned', route: '/fixture-planned', countsTowardActivationLimit: true },
  { id: 'fixture-core', status: 'available', route: '/fixture-core', countsTowardActivationLimit: false },
  { id: 'fixture-route-less', status: 'available', route: null, countsTowardActivationLimit: true },
] as const

const eligibleIds = getEligibleStandardAddonIds(testRegistry)
test('downgrade selection restricts only counted activations in their exact workspace', () => {
  const first = { workspaceId: 'ws-a', addonId: 'kassenbuch-de' }
  const second = { ...first, workspaceId: 'ws-b' }
  const uncounted = { ...first, addonId: 'fixture-core' }
  const selected = resolveOperationalAddonKeys([first, second], 1, [getAddonActivationKey(first)])
  assert.equal(passesAddonSlotSelection(first, eligibleIds, selected), true)
  assert.equal(passesAddonSlotSelection(second, eligibleIds, selected), false)
  assert.equal(passesAddonSlotSelection(uncounted, eligibleIds, selected), true)
  assert.equal(passesAddonSlotSelection(uncounted, eligibleIds, new Set()), true)
  assert.equal(passesAddonSlotSelection(first, eligibleIds, new Set()), false)
})

const activations = [
  { workspaceId: 'ws-a', addonId: 'cash-book' },
  { workspaceId: 'ws-b', addonId: 'mail' },
  { workspaceId: 'ws-a', addonId: 'analytics' },
]

test('only available routed standard addons consume activation slots', () => {
  assert.deepEqual(eligibleIds, ['kassenbuch-de', 'fixture-extra'])
  assert.doesNotMatch(productionRegistry, /fixture-extra|fixture-planned|fixture-core/)
})

test('catalog quota, downgrade selection and Kassenbuch write checks share addon eligibility rules', () => {
  assert.match(activationRoute, /getEligibleStandardAddonIds\(runtimeRegistry\)/)
  assert.match(activationRoute, /countActiveStandardAddons\(/)
  assert.match(selectionRoute, /getEligibleStandardAddonIds\(runtimeRegistry\)/)
  assert.match(cashBookServer, /getEligibleStandardAddonIds\(getRuntimeAddonRegistry/)
  assert.match(cashBookServer, /countActiveStandardAddons\(/)
})

test('Free allows the first standard addon and requires a choice after downgrade overage', () => {
  const limit = getStandardAddonActivationLimit('free', 'free')
  const active = [
    { workspaceId: 'workspace-a', addonId: 'kassenbuch-de', enabled: true },
    { workspaceId: 'workspace-b', addonId: 'fixture-extra', enabled: true },
  ]
  assert.equal(limit, 1)
  assert.equal(countActiveStandardAddons(active, eligibleIds), 2)
  assert.equal(needsAddonEntitlementSelection(1, limit), false)
  assert.equal(needsAddonEntitlementSelection(2, limit), true)
  assert.deepEqual(
    [...resolveOperationalAddonKeys(active, limit, ['workspace-b:fixture-extra'])],
    ['workspace-b:fixture-extra'],
  )
})

test('Trial allows two selected standard addons and rejects activation over the limit', () => {
  const limit = getStandardAddonActivationLimit('starter', 'trialing')
  const active = [
    { workspaceId: 'workspace-a', addonId: 'kassenbuch-de', enabled: true },
    { workspaceId: 'workspace-b', addonId: 'fixture-extra', enabled: true },
    { workspaceId: 'workspace-c', addonId: 'fixture-extra', enabled: true },
  ]
  assert.equal(limit, 2)
  assert.equal(needsAddonEntitlementSelection(countActiveStandardAddons(active, eligibleIds), limit), true)
  assert.deepEqual(
    [...resolveOperationalAddonKeys(active, limit, ['workspace-a:kassenbuch-de', 'workspace-c:fixture-extra'])].sort(),
    ['workspace-a:kassenbuch-de', 'workspace-c:fixture-extra'],
  )
})

test('Pro has no standard-addon count restriction, and duplicate activation identities count once', () => {
  const active = [
    { workspaceId: 'workspace-a', addonId: 'kassenbuch-de', enabled: true },
    { workspaceId: 'workspace-a', addonId: 'kassenbuch-de', enabled: true },
    { workspaceId: 'workspace-b', addonId: 'fixture-extra', enabled: true },
    { workspaceId: 'workspace-c', addonId: 'fixture-core', enabled: true },
    { workspaceId: 'workspace-d', addonId: 'fixture-extra', enabled: false },
  ]
  const limit = getStandardAddonActivationLimit('pro', 'active')
  assert.equal(limit, null)
  assert.equal(countActiveStandardAddons(active, eligibleIds), 2)
  assert.equal(needsAddonEntitlementSelection(100, limit), false)
  assert.equal(resolveOperationalAddonKeys(
    active.filter((activation) => activation.enabled && eligibleIds.includes(activation.addonId)),
    limit,
    [],
  ).size, 2)
})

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
