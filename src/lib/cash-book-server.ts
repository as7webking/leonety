import 'server-only'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { builtInAddonRegistry } from '@/lib/addons/registry'
import { getRuntimeAddonRegistry } from '@/lib/addons/runtime-availability'
import { getCashBookActivationError } from '@/lib/cash-book-activation'
import { resolveAccountAccessForUser } from '@/lib/account-access-server'
import { getStandardAddonActivationLimit } from '@/lib/billing/plans'
import { countActiveStandardAddons, getAddonActivationKey, getEligibleStandardAddonIds, needsAddonEntitlementSelection } from '@/lib/addon-entitlements'

export async function getCashBookRequestContext(
  workspaceId: string,
  requireActivationRecord = true,
  requireEnabled = false,
) {
  const addon = getRuntimeAddonRegistry(process.env, builtInAddonRegistry).find((item) => item.id === 'kassenbuch-de')
  if (!addon || addon.status !== 'available' || !addon.route) {
    return { error: 'addon_unavailable' as const, status: 404 as const }
  }

  const supabase = await createServerSupabaseClient()
  const { data: authData, error: authError } = await supabase.auth.getUser()
  if (authError || !authData.user) return { error: 'not_authenticated' as const, status: 401 as const }

  const { data: company, error: companyError } = await supabase
    .from('companies')
    .select('id, name, owner_id')
    .eq('id', workspaceId)
    .eq('owner_id', authData.user.id)
    .maybeSingle()
  if (companyError) return { error: 'workspace_check_failed' as const, status: 503 as const }
  if (!company) return { error: 'workspace_access_denied' as const, status: 403 as const }

  let activation: { enabled: boolean } | null = null
  if (requireActivationRecord || requireEnabled) {
    const { data, error } = await supabase
      .from('workspace_addon_activations')
      .select('enabled')
      .eq('company_id', workspaceId)
      .eq('addon_id', 'kassenbuch-de')
      .maybeSingle()
    if (error) return { error: 'addon_state_unavailable' as const, status: 503 as const }
    activation = data
  }

  const activationError = getCashBookActivationError(activation, requireActivationRecord, requireEnabled)
  if (activationError) return activationError

  let operational = activation?.enabled === true
  let operationalError: 'addon_entitlement_selection_required' | 'addon_restricted_by_entitlement' = 'addon_entitlement_selection_required'
  if (activation?.enabled) {
    try {
      const account = await resolveAccountAccessForUser(authData.user.id, authData.user.email)
      const limit = getStandardAddonActivationLimit(account.accountAccess.plan, account.accountAccess.status)
      const standardIds = getEligibleStandardAddonIds(getRuntimeAddonRegistry(process.env, builtInAddonRegistry))
      if (limit !== null && standardIds.length > 0) {
        const { data: activeRows, error: activeError } = await supabase.from('workspace_addon_activations')
          .select('company_id, addon_id').in('company_id', account.companyIds)
          .in('addon_id', standardIds).eq('enabled', true)
        if (activeError) throw activeError
        const activeCount = countActiveStandardAddons(
          (activeRows ?? []).map((row) => ({ workspaceId: row.company_id, addonId: row.addon_id, enabled: true })),
          standardIds,
        )
        if (needsAddonEntitlementSelection(activeCount, limit)) {
          const [{ data: state, error: stateError }, { data: choices, error: choicesError }] = await Promise.all([
            supabase.from('workspace_addon_entitlement_selection_state').select('selected_limit')
              .eq('owner_id', authData.user.id).maybeSingle<{ selected_limit: number }>(),
            supabase.from('workspace_addon_entitlement_selections').select('company_id, addon_id')
              .eq('owner_id', authData.user.id),
          ])
          if (stateError || choicesError) throw stateError ?? choicesError
          const selected = new Set((choices ?? []).map((choice) => getAddonActivationKey({ workspaceId: choice.company_id, addonId: choice.addon_id })))
          const key = getAddonActivationKey({ workspaceId, addonId: 'kassenbuch-de' })
          if (state?.selected_limit === limit) {
            operational = selected.has(key)
            if (!operational) operationalError = 'addon_restricted_by_entitlement'
          } else {
            operational = false
          }
        }
      }
    } catch {
      operational = false
      if (requireEnabled) return { error: 'addon_entitlement_unavailable' as const, status: 503 as const }
    }
  }

  if (requireEnabled && !operational) {
    return { error: operationalError, status: operationalError === 'addon_entitlement_selection_required' ? 409 as const : 403 as const }
  }

  return { supabase, user: authData.user, company, activation, operational }
}
