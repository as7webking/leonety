import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

// Activation reads require the owner's RLS context, not the service role.
export async function readActiveStandardAddons(
  client: SupabaseClient,
  companyIds: string[],
  addonIds: string[],
): Promise<{ company_id: string; addon_id: string }[]> {
  if (!companyIds.length || !addonIds.length) return []
  const { data, error, count } = await client.from('workspace_addon_activations')
    .select('company_id, addon_id', { count: 'exact' })
    .in('company_id', companyIds)
    .in('addon_id', addonIds)
    .eq('enabled', true)
  if (error) throw error
  // PostgREST can cap the returned rows even on a successful response.
  if (!data || count !== data.length) throw new Error('incomplete_addon_usage')
  return data
}
