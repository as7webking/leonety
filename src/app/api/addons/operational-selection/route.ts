import { NextResponse } from 'next/server'
import { z } from 'zod'
import { resolveAccountAccessForUser } from '@/lib/account-access-server'
import { getStandardAddonActivationLimit } from '@/lib/billing/plans'
import { builtInAddonRegistry, hasRequiredAddonPermissions } from '@/lib/addons/registry'
import { getRuntimeAddonRegistry } from '@/lib/addons/runtime-availability'
import { getEligibleStandardAddonIds } from '@/lib/addon-entitlements'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'
import { createServerSupabaseClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'

const selectionSchema = z.object({
  selected: z.array(z.object({
    workspaceId: z.string().uuid(),
    addonId: z.string().min(1).max(80),
  }).strict()).max(100),
}).strict()

export async function PUT(request: Request) {
  try {
    const parsed = selectionSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'invalid_addon_selection' }, { status: 400 })

    const supabase = await createServerSupabaseClient()
    const { data: authData, error: authError } = await supabase.auth.getUser()
    if (authError || !authData.user) return NextResponse.json({ error: 'not_authenticated' }, { status: 401 })

    const account = await resolveAccountAccessForUser(authData.user.id, authData.user.email)
    const activationLimit = getStandardAddonActivationLimit(account.accountAccess.plan, account.accountAccess.status)
    if (activationLimit === null) return NextResponse.json({ error: 'addon_selection_not_required' }, { status: 409 })

    const runtimeRegistry = getRuntimeAddonRegistry(process.env, builtInAddonRegistry)
    const eligibleIds = new Set<string>(getEligibleStandardAddonIds(runtimeRegistry)
      .filter((addonId) => {
        const addon = runtimeRegistry.find((entry) => entry.id === addonId)
        return addon !== undefined && hasRequiredAddonPermissions(addon, ['workspace:owner'])
      }))
    if (parsed.data.selected.some((item) => !account.companyIds.includes(item.workspaceId) || !eligibleIds.has(item.addonId))) {
      return NextResponse.json({ error: 'addon_selection_invalid_scope' }, { status: 403 })
    }
    const unique = new Set(parsed.data.selected.map((item) => `${item.workspaceId}:${item.addonId}`))
    if (unique.size !== parsed.data.selected.length || parsed.data.selected.length > activationLimit) {
      return NextResponse.json({ error: 'addon_selection_limit_invalid', limit: activationLimit }, { status: 400 })
    }

    const admin = createSupabaseAdminClient()
    const { data, error } = await admin.rpc('set_workspace_addon_entitlement_selection_v1', {
      p_owner_id: authData.user.id,
      p_actor_id: authData.user.id,
      p_standard_addon_ids: [...eligibleIds],
      p_selected: parsed.data.selected.map((item) => ({ company_id: item.workspaceId, addon_id: item.addonId })),
    })
    if (error?.code === '22023') {
      return NextResponse.json({ error: 'addon_selection_stale' }, { status: 409 })
    }
    if (error) throw error
    if (!(data as { ok?: boolean } | null)?.ok) throw new Error('addon_selection_not_persisted')

    return NextResponse.json({ selected: parsed.data.selected }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[addons] entitlement selection failed', { message: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'addon_selection_unavailable' }, { status: 503 })
  }
}
