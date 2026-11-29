import 'server-only'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { builtInAddonRegistry } from '@/lib/addons/registry'
import { getRuntimeAddonRegistry } from '@/lib/addons/runtime-availability'

export async function getCashBookRequestContext(workspaceId: string, requireActivationRecord = true) {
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
  if (requireActivationRecord) {
    const { data, error } = await supabase
      .from('workspace_addon_activations')
      .select('enabled')
      .eq('company_id', workspaceId)
      .eq('addon_id', 'kassenbuch-de')
      .maybeSingle()
    if (error) return { error: 'addon_state_unavailable' as const, status: 503 as const }
    if (!data) return { error: 'addon_not_installed' as const, status: 404 as const }
    activation = data
  }

  return { supabase, user: authData.user, company, activation }
}
