import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getEnabledAddonNavigationItems, getNavigationForMode } from '../components/app-shell/navigation-items.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { builtInAddonRegistry } from './addons/registry.ts'

test('catalog navigation is present in both modes and leaves existing workspace links in place', () => {
  for (const mode of ['personal', 'business'] as const) {
    const navigation = getNavigationForMode(mode)
    const links = [...navigation.primary, ...navigation.groups.flatMap((group) => group.items)]
    assert.ok(links.some((item) => item.href === '/app/addons' && item.labelKey === 'nav.addons'))
    assert.equal(navigation.addonGroup, null)
  }

  const workspaceLinks = getNavigationForMode('business').groups.find((group) => group.labelKey === 'nav.workspace')?.items.map((item) => item.href)
  assert.deepEqual(workspaceLinks?.slice(-2), ['/app/settings', '/app/addons'])
})

test('only supplied active addon links enter the dedicated sidebar group', () => {
  const readyAddon = builtInAddonRegistry[0]
  const navigation = getNavigationForMode('business', [{
    href: '/kassenbuch', labelKey: readyAddon.titleKey, icon: () => null,
  }])
  assert.deepEqual(navigation.addonGroup?.items.map((item) => item.href), ['/kassenbuch'])

  const disabled = getNavigationForMode('business')
  assert.equal(disabled.addonGroup, null)
})

test('sidebar addon links are limited to available registry routes returned for the workspace', () => {
  const fixture = [{ ...builtInAddonRegistry[0], status: 'planned' as const }]
  const planned = getEnabledAddonNavigationItems(['kassenbuch-de'], fixture)
  assert.equal(getEnabledAddonNavigationItems(['kassenbuch-de'], builtInAddonRegistry).length, 1)
  assert.deepEqual(planned, [])
  const nonProductionEnabled = getEnabledAddonNavigationItems(['kassenbuch-de'], fixture, ['kassenbuch-de'])
  assert.deepEqual(nonProductionEnabled.map((item) => item.href), ['/kassenbuch'])
  assert.deepEqual(getEnabledAddonNavigationItems(
    ['kassenbuch-de'],
    [{ ...builtInAddonRegistry[0], status: 'unavailable' }],
    ['kassenbuch-de'],
  ), [])
  assert.equal(builtInAddonRegistry[0].route, '/kassenbuch')
  assert.equal(builtInAddonRegistry[0].status, 'available')

  const registrySource = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')
  const navigationSource = readFileSync(new URL('../components/app-shell/navigation-items.ts', import.meta.url), 'utf8')
  assert.match(navigationSource, /addon\.status === 'planned' && runtimeAvailable\.has\(addon\.id\)/)
  assert.match(navigationSource, /addon\.navigation/)
  assert.match(registrySource, /resolveWorkspaceAddonActivationStates/)
})

test('desktop and mobile render the same dynamic addon group and include it in active-route resolution', () => {
  const desktop = readFileSync(new URL('../components/app-shell/app-sidebar.tsx', import.meta.url), 'utf8')
  const mobile = readFileSync(new URL('../components/app-shell/mobile-drawer-client.tsx', import.meta.url), 'utf8')
  const navigationHook = readFileSync(new URL('../components/app-shell/use-app-navigation.ts', import.meta.url), 'utf8')

  const list = readFileSync(new URL('../components/app-shell/navigation-list.tsx', import.meta.url), 'utf8')
  assert.match(desktop, /<NavigationList/)
  assert.match(mobile, /<NavigationList/)
  assert.match(list, /\.\.\.navigation.groups, navigation.addonGroup/)
  assert.match(list, /group.items.map\(renderLink\)/)
  assert.match(list, /aria-current=\{active \? 'page' : undefined\}/)
  assert.match(navigationHook, /getEnabledAddonNavigationItems\(enabledAddonIds, builtInAddonRegistry, availableAddonIds\)/)
  assert.match(navigationHook, /navigation\.addonGroup\?\.items/)
})

test('catalog is authenticated and consumes persisted workspace activation state', () => {
  const page = readFileSync(new URL('../app/(app)/addons/page.tsx', import.meta.url), 'utf8')
  const appLayout = readFileSync(new URL('../app/(app)/layout.tsx', import.meta.url), 'utf8')
  const proxy = readFileSync(new URL('../proxy.ts', import.meta.url), 'utf8')
  const api = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
  const provider = readFileSync(new URL('../contexts/workspace-addon-context.tsx', import.meta.url), 'utf8')

  assert.match(appLayout, /AuthenticatedLayout/)
  assert.match(proxy, /const protectedRoutes = \['\/app'\]/)
  assert.match(page, /useWorkspaceAddons/)
  assert.match(page, /addons\.loadFailed/)
  assert.match(page, /activationLimitReached/)
  assert.match(page, /addons\.activationLimitReached/)
  assert.match(page, /addons\.catalog\.empty/)
  assert.match(page, /addons\.category\.\$\{addon\.category\}/)
  assert.match(page, /setDeactivationTarget\(addon\.id\)/)
  assert.match(page, /\}, \[currentCompanyId\]\)/)
  assert.match(page, /ConfirmDialog/)
  assert.match(page, /targetAddon\.details\.deactivationKey/)
  assert.match(page, /destructive/)
  assert.match(api, /auth\.getUser\(\)/)
  assert.match(api, /account\.companyIds\.includes\(parsed\.data\.workspaceId\)/)
  assert.match(api, /\.rpc\('set_workspace_addon_activation_with_limit_v1'/)
  assert.match(api, /createSupabaseAdminClient/)
  assert.doesNotMatch(api, /from\('workspace_addon_activations'\)[\s\S]{0,250}\.upsert\(/)
  assert.match(api, /hasRequiredAddonPermissions\(addon, \['workspace:owner'\]\)/)
  assert.match(api, /canChangeWorkspaceAddonActivation\(addon, parsed\.data\.enabled\)/)
  assert.match(api, /resolveOperationalAddonIds\(activationsWithEntitlement\)/)
  assert.match(provider, /resolveOperationalAddonIds\(activations\)/)
  const catalog = readFileSync(new URL('../components/addons/catalog-state.ts', import.meta.url), 'utf8')
  assert.match(catalog, /activation\?\.canOpen/)
  assert.match(page, /active && addon\.route/)
  assert.match(provider, /snapshot\.workspaceId === currentCompanyId/)
  assert.match(provider, /AbortController/)
  assert.doesNotMatch(provider, /localStorage/)
})
