import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getRuntimeAddonRegistry, isKassenbuchDeNonProductionEnabled, isKassenbuchRouteAvailable } from './addons/runtime-availability.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { builtInAddonRegistry } from './addons/registry.ts'

const planned = [{ ...builtInAddonRegistry[0], status: 'planned' as const }]

test('released cash book is available without an override but never auto-activated', () => {
  assert.equal(isKassenbuchRouteAvailable({ VERCEL_ENV: 'production' }, builtInAddonRegistry), true)
  assert.equal(builtInAddonRegistry[0].defaultEnabled, false)
})

test('production stays closed for planned addons even when the non-production opt-in is accidentally present', () => {
  const environment = {
    NODE_ENV: 'production',
    VERCEL_ENV: 'production',
    LEONETY_DEPLOYMENT_ENV: 'production',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://production-project.supabase.co',
  }

  assert.equal(isKassenbuchDeNonProductionEnabled(environment), false)
  assert.equal(isKassenbuchRouteAvailable(environment, planned), false)
  assert.equal(getRuntimeAddonRegistry(environment, planned)[0].status, 'planned')
  assert.equal(planned[0].status, 'planned')
})

test('local and explicitly identified staging runtimes require explicit opt-in', () => {
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'development', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    LEONETY_DEPLOYMENT_ENV: 'local', NEXT_PUBLIC_SUPABASE_URL: 'https://production-project.supabase.co',
  }), false)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'development', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    LEONETY_DEPLOYMENT_ENV: 'local', NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
  }), true)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'development', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    LEONETY_DEPLOYMENT_ENV: 'local', NEXT_PUBLIC_SUPABASE_URL: 'https://local-proxy.example.test',
  }), false)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'development', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    LEONETY_DEPLOYMENT_ENV: 'local', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  }), true)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', VERCEL_ENV: 'preview', LEONETY_DEPLOYMENT_ENV: 'staging',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://staging-project.supabase.co',
    LEONETY_STAGING_SUPABASE_URL: 'https://staging-project.supabase.co',
  }), true)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', VERCEL_ENV: 'preview', LEONETY_DEPLOYMENT_ENV: 'staging',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://production-project.supabase.co',
    LEONETY_STAGING_SUPABASE_URL: 'https://staging-project.supabase.co',
  }), false)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', VERCEL_ENV: 'production', LEONETY_DEPLOYMENT_ENV: 'staging',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://staging-project.supabase.co',
    LEONETY_STAGING_SUPABASE_URL: 'https://staging-project.supabase.co',
  }), false)
  assert.equal(isKassenbuchDeNonProductionEnabled({
    NODE_ENV: 'production', LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://staging-project.supabase.co',
    LEONETY_STAGING_SUPABASE_URL: 'https://staging-project.supabase.co',
  }), false)
})

test('runtime availability changes only a server-derived registry copy and keeps the addon opt-in', () => {
  const runtime = getRuntimeAddonRegistry({
    NODE_ENV: 'development', LEONETY_DEPLOYMENT_ENV: 'local',
    LEONETY_KASSENBUCH_DE_NONPRODUCTION: 'true', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  }, planned)
  assert.equal(runtime[0].status, 'available')
  assert.equal(runtime[0].defaultEnabled, false)
  assert.equal(planned[0].status, 'planned')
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
  assert.match(api, /account\.companyIds\.includes\(parsed\.data\.workspaceId\)/)
  assert.match(cashBookServer, /getRuntimeAddonRegistry\(process\.env, builtInAddonRegistry\)/)
  assert.match(cashBookServer, /\.eq\('owner_id', authData\.user\.id\)/)
  assert.match(cashBookServer, /workspace_addon_activations/)
})
