import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { addonFoundationDictionaries } from './addon-foundation-i18n.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { builtInAddonRegistry } from './addons/registry.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { catalogState } from '../components/addons/catalog-state.ts'

test('catalog separates persisted activation, operational access and runtime availability', () => {
  const addon = builtInAddonRegistry[0]
  const off = { addonId: addon.id, lifecycle: 'available' as const, enabled: false, available: true, canManage: true, canOpen: false, canEnable: true, operational: true }
  const on = { ...off, enabled: true, canOpen: true, lifecycle: 'activated' as const }
  assert.equal(catalogState(addon).statusKey, 'addons.status.unknown')
  assert.equal(catalogState(addon, off).canActivate, true)
  assert.equal(catalogState(addon, off).planned, false)
  assert.equal(catalogState(addon, { ...off, lifecycle: 'deactivated' }).inactive, true)
  assert.equal(catalogState(addon, off, true).canActivate, false)
  assert.equal(catalogState(addon, on, true).active, true)
  assert.equal(catalogState(addon, on).canDeactivate, true)
  assert.equal(catalogState(addon, { ...on, canManage: false }).canDeactivate, false)
  assert.equal(catalogState(addon, { ...on, operational: false }).active, false)
  assert.equal(catalogState(addon, { ...off, lifecycle: 'restricted-by-entitlement' }).canActivate, false)
  for (const lifecycle of ['planned', 'unavailable'] as const) {
    for (const enabled of [true, false]) {
      const row = catalogState(addon, { ...on, lifecycle, available: false, enabled })
      assert.equal(row.planned, lifecycle === 'planned')
      assert.equal(row.showEnabled, enabled && lifecycle === 'unavailable')
      if (enabled && row.planned) assert.equal(row.statusKey, 'addons.enabledButUnavailable')
      assert.equal(row.active || row.canActivate || row.canDeactivate, false)
    }
  }
})


const page = readFileSync(new URL('../app/(app)/addons/page.tsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
const registry = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')

test('catalog supports localized search, category and lifecycle filters from persisted access state', () => {
  assert.match(page, /value=\{search\}/)
  assert.match(page, /categoryFilter === 'all' \|\| addon\.category === categoryFilter/)
  assert.match(page, /catalogFilter === 'planned' && planned/)
  assert.match(page, /aria-pressed=\{catalogFilter === filter\}/)
  assert.match(page, /active && addon\.route/)
  assert.match(page, /activationUsage\?\.remaining === 0/)
  assert.match(page, /href="\/upgrade"/)
  assert.match(page, /BookOpenCheck/)
  assert.match(page, /encodeURIComponent\(addon\.id\)/)
  assert.match(page, /catalogState\(/)
  assert.match(registry, /documentationReference: '\/docs\/kassenbuch-de'/)
  assert.match(registry, /changelogReference: null/)
  assert.match(registry, /status: 'available'/)
})

test('dedicated addon details remain informational for planned addons and reuse guarded activation', () => {
  const route = readFileSync(new URL('../app/(app)/addons/[addonId]/page.tsx', import.meta.url), 'utf8')
  const details = readFileSync(new URL('../components/addons/addon-details.tsx', import.meta.url), 'utf8')
  assert.match(route, /builtInAddonRegistry\.find/)
  assert.match(route, /notFound\(\)/)
  assert.match(details, /addon\.details\.featureKeys\.map/)
  assert.match(details, /state\?\.canManage && state\.canEnable/)
  assert.match(details, /state\?\.canOpen && addon\.route/)
  assert.match(details, /setEnabled\(addon\.id, enabled\)/)
  assert.match(details, /addon\.documentationReference/)
  assert.match(details, /addon\.details\.retentionKey/)
})

test('addon detail metadata links to truthful localized documentation without inventing release history', () => {
  const addon = builtInAddonRegistry.find((item) => item.id === 'kassenbuch-de')
  assert.ok(addon)
  assert.equal(addon.documentationReference, '/docs/kassenbuch-de')
  assert.equal(addon.changelogReference, null)
  assert.equal(addon.status, 'available')

  const keys = [
    addon.details.descriptionKey,
    addon.details.activationKey,
    addon.details.deactivationKey,
    addon.details.retentionKey,
    ...addon.details.featureKeys,
    'addons.details.detailedDescription',
    'addons.details.features',
    'addons.details.version',
    'addons.details.developer',
    'addons.details.category',
    'addons.details.availability',
    'addons.details.workspaceStatus',
    'addons.details.permissions',
    'addons.details.entitlements',
    'addons.details.dependencies',
    'addons.details.dataRetention',
    'addons.details.activation',
    'addons.details.deactivation',
    'addons.details.documentation',
    'addons.details.changelog',
    'addons.details.notProvided',
    'addons.details.none',
    'addons.details.permission.workspace.owner',
    'addons.details.standardSlot',
    'addons.details.activationStatus.active',
    'addons.details.activationStatus.inactive',
    'addons.details.activationStatus.notActivated',
  ] as const
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    const dictionary = addonFoundationDictionaries[locale] as Record<string, string>
    for (const key of keys) {
      assert.ok(dictionary[key]?.trim(), `${locale} missing ${key}`)
    }
  }

  const documentationPage = readFileSync(new URL('../app/docs/kassenbuch-de/documentation-content.tsx', import.meta.url), 'utf8')
  assert.match(documentationPage, /addon\.details\.featureKeys\.map/)
  assert.match(documentationPage, /kassenbuch\.docs\.availabilityBody/)
  assert.match(documentationPage, /addon\.details\.retentionKey/)
})

test('activation usage is counted from enabled eligible records across owned workspaces', () => {
  assert.match(api, /resolveAccountAccessForUser\(auth\.user\.id, auth\.user\.email, \{ readOnly: true \}\)/)
  assert.match(api, /account\.companyIds\.includes\(parsedWorkspaceId\.data\)/)
  assert.match(api, /readActiveStandardAddons\(auth\.client, account\.companyIds, standardAddonIds\)/)
  const usage = readFileSync(new URL('./addon-usage-server.ts', import.meta.url), 'utf8')
  assert.match(usage, /\.in\('company_id', companyIds\)/)
  assert.match(usage, /\.in\('addon_id', addonIds\)/)
  assert.match(usage, /\.eq\('enabled', true\)/)
  assert.match(usage, /count: 'exact'[\s\S]*count !== data\.length/)
  assert.match(api, /activationUsage = \{[\s\S]*limit: activationLimit,[\s\S]*used: activeStandardAddonCount,[\s\S]*remaining:/)
})

test('catalog UX strings and activation-slot labels exist in all seven locales', () => {
  const keys = [
    'addons.catalog.search',
    'addons.catalog.categoryAll',
    'addons.catalog.filter.all',
    'addons.catalog.filter.active',
    'addons.catalog.filter.inactive',
    'addons.catalog.filter.planned',
    'addons.catalog.noResults',
    'addons.catalog.documentationUnavailable',
    'addons.catalog.details',
    'addons.activationUsage.scope',
    'addons.activationUsage.limit',
    'addons.activationUsage.used',
    'addons.activationUsage.remaining',
    'addons.activationUsage.full',
    'addons.activationUsage.upgrade',
    'addons.entitlementSelection.title',
    'addons.entitlementSelection.description',
    'addons.entitlementSelection.count',
    'addons.entitlementSelection.save',
    'addons.entitlementSelection.saving',
    'addons.entitlementSelection.saveFailed',
    'addons.entitlementSelection.restricted',
    'addons.entitlementSelection.manage',
  ] as const
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    for (const key of keys) assert.ok(addonFoundationDictionaries[locale][key].trim(), `${locale} missing ${key}`)
  }
})
