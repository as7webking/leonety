import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { addonFoundationDictionaries } from './addon-foundation-i18n.ts'

const page = readFileSync(new URL('../app/(app)/addons/page.tsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
const registry = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')

test('catalog supports localized search, category and lifecycle filters from persisted access state', () => {
  assert.match(page, /value=\{search\}/)
  assert.match(page, /categoryFilter === 'all' \|\| addon\.category === categoryFilter/)
  assert.match(page, /activation\?\.enabled && activation\.available && activation\.canOpen/)
  assert.match(page, /catalogFilter === 'planned' && planned/)
  assert.match(page, /aria-pressed=\{catalogFilter === filter\}/)
  assert.match(page, /activation\?\.canOpen && addon\.route/)
  assert.match(page, /activationUsage\.remaining === 0/)
  assert.match(page, /href="\/upgrade"/)
  assert.match(page, /addon\.documentationReference/)
  assert.match(page, /Boxes className/)
  assert.match(page, /aria-expanded=\{detailsOpen\}/)
  assert.match(page, /canActivate = Boolean\(activation\?\.canManage && activation\.canEnable && available && !enabled\)/)
  assert.match(page, /canDeactivate = Boolean\(activation\?\.canManage && activation\.enabled && available\)/)
  assert.match(page, /t\(availabilityKey\)/)
  assert.match(page, /addons\.status\.enabled/)
  assert.match(page, /addons\.status\.disabled/)
  assert.match(registry, /documentationReference: null/)
  assert.match(registry, /status: 'planned'/)
})

test('activation usage is counted from enabled eligible records across owned workspaces', () => {
  assert.match(api, /resolveAccountAccessForUser\(auth\.user\.id, auth\.user\.email, \{ readOnly: true \}\)/)
  assert.match(api, /account\.companyIds\.includes\(parsedWorkspaceId\.data\)/)
  assert.match(api, /\.in\('company_id', account\.companyIds\)/)
  assert.match(api, /\.in\('addon_id', standardAddonIds\)/)
  assert.match(api, /\.eq\('enabled', true\)/)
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
