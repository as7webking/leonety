import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getRuntimeAddonRegistry, isKassenbuchDeNonProductionEnabled, isKassenbuchRouteAvailable } from './addons/runtime-availability.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { builtInAddonRegistry } from './addons/registry.ts'

test('production stays closed even when the non-production opt-in is accidentally present', () => {
  const environment = {
    NODE_ENV: 'production',
    VERCEL_ENV: 'production',
    LEONETY_DEPLOYMENT_ENV: 'production',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
  }

  assert.equal(isKassenbuchDeNonProductionEnabled(environment), false)
  assert.equal(isKassenbuchRouteAvailable(environment, builtInAddonRegistry), false)
  assert.equal(getRuntimeAddonRegistry(environment, builtInAddonRegistry)[0].status, 'planned')
  assert.equal(builtInAddonRegistry[0].status, 'planned')
})

test('local and explicitly identified staging runtimes require explicit opt-in', () => {
  assert.equal(isKassenbuchDeNonProductionEnabled({ NODE_ENV: 'development' }), false)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'development', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
  }), true)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', VERCEL_ENV: 'preview', LEONETY_DEPLOYMENT_ENV: 'staging',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
  }), true)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', VERCEL_ENV: 'production', LEONETY_DEPLOYMENT_ENV: 'staging',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
  }), false)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
  }), false)
})

test('runtime availability changes only a server-derived registry copy and keeps the addon opt-in', () => {
  const runtime = getRuntimeAddonRegistry({
    NODE_ENV: 'development', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
  }, builtInAddonRegistry)
  assert.equal(runtime[0].status, 'available')
  assert.equal(runtime[0].defaultEnabled, false)
  assert.equal(builtInAddonRegistry[0].status, 'planned')
  assert.equal(builtInAddonRegistry[0].defaultEnabled, false)
})

test('routes and addon activation API share the gated runtime and retain server checks', () => {
  const layout = readFileSync(new URL('../app/(app)/kassenbuch/layout.tsx', import.meta.url), 'utf8')
  const api = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
  const cashBookServer = readFileSync(new URL('./cash-book-server.ts', import.meta.url), 'utf8')

  assert.match(layout, /isKassenbuchRouteAvailable\(process\.env, builtInAddonRegistry\)/)
  assert.match(layout, /notFound\(\)/)
  assert.match(api, /getRuntimeAddonRegistry\(process\.env, builtInAddonRegistry\)/)
  assert.match(api, /auth\.getUser\(\)/)
  assert.match(api, /\.eq\('owner_id', userId\)/)
  assert.match(cashBookServer, /getRuntimeAddonRegistry\(process\.env, builtInAddonRegistry\)/)
  assert.match(cashBookServer, /\.eq\('owner_id', authData\.user\.id\)/)
  assert.match(cashBookServer, /workspace_addon_activations/)
})
