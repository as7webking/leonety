import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getStandardAddonActivationLimit } from './billing/plans.ts'

const migration = readFileSync(new URL('../../supabase/migrations/20261203100000.sql', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
const registry = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')
const accountAccess = readFileSync(new URL('./account-access-server.ts', import.meta.url), 'utf8')
const billingWebhook = readFileSync(new URL('./billing/webhook-handler.ts', import.meta.url), 'utf8')

test('standard addon limits use the existing plan and authoritative trialing state', () => {
  assert.equal(getStandardAddonActivationLimit('free', 'free'), 1)
  assert.equal(getStandardAddonActivationLimit('starter', 'active'), 1)
  assert.equal(getStandardAddonActivationLimit('starter', 'trialing'), 2)
  assert.equal(getStandardAddonActivationLimit('pro', 'trialing'), 2)
  assert.equal(getStandardAddonActivationLimit('pro', 'active'), null)
  assert.equal(getStandardAddonActivationLimit('business', 'active'), null)
})

test('Kassenbuch is an eligible standard addon and is available by default without automatic activation', () => {
  assert.match(registry, /countsTowardActivationLimit: true/)
  assert.match(registry, /status: 'available'/)
})

test('addon writes derive account entitlements server-side and use the guarded database RPC', () => {
  assert.match(api, /resolveAccountAccessForUser\(auth\.user\.id, auth\.user\.email, \{ readOnly: true \}\)/)
  assert.match(api, /account\.companyIds\.includes\(parsed\.data\.workspaceId\)/)
  assert.match(api, /getStandardAddonActivationLimit\(account\.accountAccess\.plan, account\.accountAccess\.status\)/)
  assert.match(api, /\.rpc\('set_workspace_addon_activation_with_limit_v1'/)
  assert.doesNotMatch(api, /workspace_addon_activations[\s\S]*?\.upsert\(/)
})

test('trial status comes from the existing Paddle subscription webhook and expires through authoritative access resolution', () => {
  assert.match(billingWebhook, /case 'trialing':[\s\S]*return 'trialing'/)
  assert.match(accountAccess, /\.from\('billing_subscriptions'\)[\s\S]*status, current_period_start, current_period_end/)
  assert.match(accountAccess, /\['trialing', 'active'\]\.includes\(subscription\.status\)/)
  assert.match(accountAccess, /companyIds\.length > 0/)
})

test('database mutation serializes by account, counts only eligible standard addons, and is server-only', () => {
  assert.match(migration, /column_name = 'updated_at'[\s\S]*column_name = 'updated_by'/)
  assert.match(migration, /c\.relrowsecurity/)
  assert.match(migration, /workspace_addon_activations_set_audit/)
  assert.match(migration, /pg_advisory_xact_lock[\s\S]*p_owner_id/)
  assert.match(migration, /join public\.companies c on c\.id = a\.company_id[\s\S]*c\.owner_id = p_owner_id/)
  assert.match(migration, /a\.addon_id = any\(p_standard_addon_ids\)/)
  assert.match(migration, /auth\.role\(\) is distinct from 'service_role'/)
  assert.match(migration, /revoke insert, update on table public\.workspace_addon_activations from anon, authenticated/i)
  assert.match(migration, /grant execute on function public\.set_workspace_addon_activation_with_limit_v1[\s\S]*to service_role/i)
  assert.match(migration, /unchanged', true/)
  assert.match(migration, /addon_activation_limit_reached/)
})
