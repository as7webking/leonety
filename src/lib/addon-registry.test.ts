import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { addonIds, builtInAddonRegistry, canChangeWorkspaceAddonActivation, getWorkspaceAddonCapabilities, hasRequiredAddonPermissions, resolveEnabledWorkspaceAddons, resolveOperationalAddonIds, resolveWorkspaceAddonActivationStates, type BuiltInAddonDefinition } from './addons/registry.ts'

const cashBook = builtInAddonRegistry.find((addon) => addon.id === 'kassenbuch-de')!

const planned = { ...cashBook, status: 'planned' as const }

test('registry ids match the API and persistence contract', () => {
  const ids = builtInAddonRegistry.map(({ id }) => id)
  assert.deepEqual([...ids].sort(), [...addonIds].sort())
  assert.equal(new Set(ids).size, ids.length)
  for (const addon of builtInAddonRegistry) {
    assert.match(addon.id, /^[a-z0-9]+(-[a-z0-9]+)*$/)
    assert.ok(addon.id.length <= 80)
    if (addon.status === 'available') assert.ok(addon.route)
    for (const dependency of addon.dependencies) {
      assert.notEqual(dependency, addon.id)
      assert.ok(ids.includes(dependency))
    }
  }
})

test('built-in addons are stable, typed and disabled by default', () => {
  assert.ok(cashBook)
  assert.ok(builtInAddonRegistry.every((addon) => addon.defaultEnabled === false))
  assert.ok(builtInAddonRegistry.every((addon) => addon.category && addon.titleKey && addon.descriptionKey))
  assert.ok(builtInAddonRegistry.every((addon) => addon.version && addon.author && (!addon.navigation || addon.route)))
  assert.ok(builtInAddonRegistry.every((addon) => Array.isArray(addon.requiredPermissions)
    && Array.isArray(addon.requiredEntitlements)
    && Array.isArray(addon.dependencies)
    && typeof addon.countsTowardActivationLimit === 'boolean'))
  assert.equal(cashBook.status, 'available')
  assert.deepEqual(resolveEnabledWorkspaceAddons({ workspaceId: 'workspace-a', entitledAddonIds: [] }, []), [])
})

test('workspace activation is isolated and requires explicit activation, entitlement and an available route', () => {
  const availableAddon: BuiltInAddonDefinition = {
    ...cashBook,
    status: 'available',
    route: '/kassenbuch',
    requiredEntitlements: ['cash-book'],
  }
  const activations = [
    { workspaceId: 'workspace-a', addonId: 'kassenbuch-de', enabled: true },
    { workspaceId: 'workspace-b', addonId: 'kassenbuch-de', enabled: false },
  ]

  assert.deepEqual(resolveEnabledWorkspaceAddons({ workspaceId: 'workspace-a', entitledAddonIds: [] }, activations, [availableAddon]), [])
  assert.deepEqual(resolveEnabledWorkspaceAddons({ workspaceId: 'workspace-b', entitledAddonIds: ['cash-book'] }, activations, [availableAddon]), [])
  assert.deepEqual(
    resolveEnabledWorkspaceAddons({ workspaceId: 'workspace-a', entitledAddonIds: ['cash-book'] }, activations, [availableAddon]),
    [availableAddon],
  )
})

test('unknown activation ids and planned addons never contribute navigation', () => {
  const activations = [
    { workspaceId: 'workspace-a', addonId: 'unknown-addon', enabled: true },
    { workspaceId: 'workspace-a', addonId: 'kassenbuch-de', enabled: true },
  ]

  assert.deepEqual(
    resolveEnabledWorkspaceAddons({ workspaceId: 'workspace-a', entitledAddonIds: [] }, activations, [planned]),
    [],
  )
})

test('missing persisted rows resolve to disabled and availability is distinct from activation', () => {
  const [state] = resolveWorkspaceAddonActivationStates([], [planned])
  assert.equal(state.enabled, false)
  assert.equal(state.available, false)
  assert.equal(state.canEnable, false)
  assert.equal(state.canOpen, false)
  assert.equal(state.lifecycle, 'planned')

  const available: BuiltInAddonDefinition = { ...cashBook, status: 'available', route: '/app/cash' }
  assert.deepEqual(getWorkspaceAddonCapabilities(available, false), {
    available: true,
    canEnable: true,
    canOpen: false,
    lifecycle: 'available',
  })
  assert.deepEqual(getWorkspaceAddonCapabilities({ ...available, requiredEntitlements: ['cash'] }, false), {
    available: true,
    canEnable: false,
    canOpen: false,
    lifecycle: 'restricted-by-entitlement',
  })
  assert.equal(getWorkspaceAddonCapabilities(available, true).canOpen, true)
  assert.equal(getWorkspaceAddonCapabilities(available, false, [], true).lifecycle, 'deactivated')
  assert.equal(getWorkspaceAddonCapabilities({ ...available, status: 'unavailable' }, false).lifecycle, 'unavailable')
  assert.equal(canChangeWorkspaceAddonActivation(planned, true), false)
  assert.equal(canChangeWorkspaceAddonActivation(cashBook, true), true)
  assert.equal(canChangeWorkspaceAddonActivation(cashBook, false), true)
  assert.equal(canChangeWorkspaceAddonActivation(available, true), true)
  assert.equal(canChangeWorkspaceAddonActivation({ ...available, requiredEntitlements: ['cash'] }, true), false)
  assert.equal(hasRequiredAddonPermissions(available, ['workspace:owner']), true)
  assert.equal(hasRequiredAddonPermissions(available, []), false)
})

test('enabled state never opens a planned addon without an available registered route', () => {
  const [state] = resolveWorkspaceAddonActivationStates([{ addon_id: 'kassenbuch-de', enabled: true }], [planned])
  assert.equal(state.enabled, true)
  assert.equal(state.available, false)
  assert.equal(state.canOpen, false)
})

test('operational sidebar ids require persisted activation, runtime availability, entitlement and operational selection', () => {
  const activation = {
    addonId: 'kassenbuch-de' as const,
    enabled: true,
    available: true,
    canOpen: true,
    operational: true,
  }
  assert.deepEqual(resolveOperationalAddonIds([activation]), ['kassenbuch-de'])
  assert.deepEqual(resolveOperationalAddonIds([{ ...activation, operational: false }]), [])
  assert.deepEqual(resolveOperationalAddonIds([{ ...activation, canOpen: false }]), [])
  assert.deepEqual(resolveOperationalAddonIds([{ ...activation, available: false }]), [])
  assert.deepEqual(resolveOperationalAddonIds([{ ...activation, enabled: false }]), [])
})
