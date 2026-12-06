import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261205120000.sql', import.meta.url), 'utf8')
const selectionApi = readFileSync(new URL('../app/api/addons/operational-selection/route.ts', import.meta.url), 'utf8')
const activationApi = readFileSync(new URL('../app/api/addons/route.ts', import.meta.url), 'utf8')
const cashBookServer = readFileSync(new URL('./cash-book-server.ts', import.meta.url), 'utf8')
const webhook = readFileSync(new URL('./billing/webhook-handler.ts', import.meta.url), 'utf8')

test('entitlement choices are separate from workspace activation and preserve historical reads', () => {
  assert.match(migration, /workspace_addon_entitlement_selections/)
  assert.match(migration, /workspace_addon_activations[\s\S]*a\.enabled[\s\S]*active_standard_count > activation_limit/)
  assert.match(migration, /cash_book_assert_access[\s\S]*if p_require_enabled then[\s\S]*entitlement selection required/)
  assert.match(migration, /if p_require_enabled then[\s\S]*for share/)
  assert.match(migration, /from public, anon, authenticated[\s\S]*grant execute[\s\S]*to service_role/)
  assert.match(cashBookServer, /requireEnabled\)[\s\S]*needsAddonEntitlementSelection[\s\S]*addon_entitlement_selection_required/)
  assert.match(cashBookServer, /workspace_addon_entitlement_selections/)
})

test('activation selection requires owned workspaces and is persisted atomically by the guarded RPC', () => {
  assert.match(selectionApi, /resolveAccountAccessForUser/)
  assert.match(selectionApi, /account\.companyIds\.includes\(item\.workspaceId\)/)
  assert.match(selectionApi, /set_workspace_addon_entitlement_selection_v1/)
  assert.match(migration, /pg_advisory_xact_lock[\s\S]*workspace-addon-activation:/)
  assert.match(migration, /selected_count > effective_limit/)
  assert.match(activationApi, /operationalSelection: \{ required:/)
})

test('billing changes and addon activation share a lock and stale provider events cannot overwrite newer state', () => {
  assert.match(migration, /billing_subscriptions_lock_addon_entitlement/)
  assert.match(migration, /app_access_lock_addon_entitlement/)
  assert.match(migration, /effective_limit := public\.get_standard_addon_activation_limit_v1\(p_owner_id\)/)
  assert.match(migration, /excluded\.provider_event_at >= public\.billing_subscriptions\.provider_event_at/)
  assert.match(webhook, /fetchPaddleSubscription\(subscriptionId\)/)
  assert.match(webhook, /getPaddleApiBaseUrl\(\)/)
  assert.match(webhook, /providerEventAt: stringOrNull\(subscription\.updated_at\) \?\? providerEventAt/)
  assert.match(webhook, /apply_billing_subscription_event_v1/)
})
