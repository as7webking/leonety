import { NextResponse } from 'next/server'
import { z } from 'zod'
import { resolveAccountAccessForUser } from '@/lib/account-access-server'
import { getStandardAddonActivationLimit } from '@/lib/billing/plans'
import { builtInAddonRegistry, canChangeWorkspaceAddonActivation, hasRequiredAddonPermissions, resolveWorkspaceAddonActivationStates } from '@/lib/addons/registry'
import { getRuntimeAddonRegistry } from '@/lib/addons/runtime-availability'
import { getAddonActivationKey, needsAddonEntitlementSelection, resolveOperationalAddonKeys } from '@/lib/addon-entitlements'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'
import { createServerSupabaseClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'

const workspaceIdSchema = z.string().uuid()
const activationSchema = z.object({
  workspaceId: z.string().uuid(),
  addonId: z.string().min(1).max(80),
  enabled: z.boolean(),
})

function getEligibleStandardAddonIds(registry: typeof builtInAddonRegistry) {
  return registry
    .filter((entry) => entry.status === 'available' && entry.route && entry.countsTowardActivationLimit)
    .map((entry) => entry.id)
}

async function authenticate() {
  const client = await createServerSupabaseClient()
  const { data, error } = await client.auth.getUser()
  if (error || !data.user) return { response: NextResponse.json({ error: 'not_authenticated' }, { status: 401 }) }
  return { client, user: data.user }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const parsedWorkspaceId = workspaceIdSchema.safeParse(searchParams.get('workspaceId'))
    if (!parsedWorkspaceId.success) return NextResponse.json({ error: 'invalid_workspace' }, { status: 400 })

    const auth = await authenticate()
    if ('response' in auth) return auth.response
    const account = await resolveAccountAccessForUser(auth.user.id, auth.user.email, { readOnly: true })
    if (!account.companyIds.includes(parsedWorkspaceId.data)) {
      return NextResponse.json({ error: 'workspace_access_denied' }, { status: 403 })
    }

    const { data, error } = await auth.client
      .from('workspace_addon_activations')
      .select('addon_id, enabled')
      .eq('company_id', parsedWorkspaceId.data)

    if (error) throw error
    const runtimeRegistry = getRuntimeAddonRegistry(process.env, builtInAddonRegistry)
    const standardAddonIds = getEligibleStandardAddonIds(runtimeRegistry)
    const activationLimit = getStandardAddonActivationLimit(account.accountAccess.plan, account.accountAccess.status)
    let activeRows: { company_id: string; addon_id: string }[] = []
    if (account.companyIds.length > 0 && standardAddonIds.length > 0) {
      const { data: activeData, error: countError } = await createSupabaseAdminClient()
        .from('workspace_addon_activations')
        .select('company_id, addon_id')
        .in('company_id', account.companyIds)
        .in('addon_id', standardAddonIds)
        .eq('enabled', true)
      if (countError) throw countError
      activeRows = activeData ?? []
    }
    const activeStandardAddonCount = activeRows.length
    let selectedKeys: string[] = []
    let selectionResolved = false
    if (needsAddonEntitlementSelection(activeStandardAddonCount, activationLimit)) {
      const admin = createSupabaseAdminClient()
      const [{ data: selectionState, error: stateError }, { data: selectionRows, error: selectionError }] = await Promise.all([
        admin.from('workspace_addon_entitlement_selection_state')
          .select('selected_limit').eq('owner_id', auth.user.id).maybeSingle<{ selected_limit: number }>(),
        admin.from('workspace_addon_entitlement_selections')
          .select('company_id, addon_id').eq('owner_id', auth.user.id),
      ])
      if (stateError || selectionError) throw stateError ?? selectionError
      const activeKeys = new Set(activeRows.map((row) => getAddonActivationKey({ workspaceId: row.company_id, addonId: row.addon_id })))
      selectedKeys = (selectionRows ?? [])
        .map((row) => getAddonActivationKey({ workspaceId: row.company_id, addonId: row.addon_id }))
        .filter((key) => activeKeys.has(key))
      selectionResolved = selectionState?.selected_limit === activationLimit
      const companyRows = activeStandardAddonCount > 0
        ? await admin.from('companies').select('id, name').in('id', [...new Set(activeRows.map((row) => row.company_id))])
        : { data: [], error: null }
      if (companyRows.error) throw companyRows.error
      const names = new Map((companyRows.data ?? []).map((company) => [company.id, company.name]))
      const operationalKeys = resolveOperationalAddonKeys(activeRows.map((row) => ({ workspaceId: row.company_id, addonId: row.addon_id })), activationLimit, selectionResolved ? selectedKeys : [])
      const operationalChoices = activeRows.map((row) => ({
        workspaceId: row.company_id,
        workspaceName: names.get(row.company_id) ?? '',
        addonId: row.addon_id,
        selected: operationalKeys.has(getAddonActivationKey({ workspaceId: row.company_id, addonId: row.addon_id })),
      }))
      const currentOperationalIds = operationalChoices
        .filter((choice) => choice.workspaceId === parsedWorkspaceId.data && choice.selected)
        .map((choice) => choice.addonId)
      const currentStates = new Set(currentOperationalIds)
      const activationsWithEntitlement = resolveWorkspaceAddonActivationStates(data ?? [], runtimeRegistry).map((activation) => ({
        ...activation,
        canManage: true,
        operational: !activation.enabled || !activation.available || currentStates.has(activation.addonId),
      }))
      return NextResponse.json({
        workspaceId: parsedWorkspaceId.data,
        activations: activationsWithEntitlement,
        enabledAddonIds: activationsWithEntitlement.filter((activation) => activation.canOpen).map((activation) => activation.addonId),
        activationUsage: { limit: activationLimit, used: activeStandardAddonCount, remaining: Math.max(0, (activationLimit ?? 0) - activeStandardAddonCount) },
        operationalSelection: { required: true, resolved: selectionResolved, selectedKeys, choices: operationalChoices },
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const activationUsage = {
      limit: activationLimit,
      used: activeStandardAddonCount,
      remaining: activationLimit === null ? null : Math.max(0, activationLimit - activeStandardAddonCount),
    }
    const activations = resolveWorkspaceAddonActivationStates(data ?? [], runtimeRegistry).map((activation) => ({
      ...activation,
      canManage: true,
      operational: true,
    }))

    return NextResponse.json({
      workspaceId: parsedWorkspaceId.data,
      activations,
      enabledAddonIds: activations.filter((activation) => activation.canOpen).map((activation) => activation.addonId),
      activationUsage,
      operationalSelection: { required: false, resolved: true, selectedKeys: [], choices: [] },
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[addons] activation read failed', { message: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'addon_status_unavailable' }, { status: 503 })
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const parsed = activationSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'invalid_activation' }, { status: 400 })

    const runtimeRegistry = getRuntimeAddonRegistry(process.env, builtInAddonRegistry)
    const addon = runtimeRegistry.find((entry) => entry.id === parsed.data.addonId)
    if (!addon) return NextResponse.json({ error: 'unknown_addon' }, { status: 404 })

    const auth = await authenticate()
    if ('response' in auth) return auth.response

    if (!hasRequiredAddonPermissions(addon, ['workspace:owner'])) {
      return NextResponse.json({ error: 'addon_permission_denied' }, { status: 403 })
    }

    if (!canChangeWorkspaceAddonActivation(addon, parsed.data.enabled)) {
      return NextResponse.json({ error: 'addon_not_available' }, { status: 409 })
    }

    const account = await resolveAccountAccessForUser(auth.user.id, auth.user.email)
    if (!account.companyIds.includes(parsed.data.workspaceId)) {
      return NextResponse.json({ error: 'workspace_access_denied' }, { status: 403 })
    }

    const limit = getStandardAddonActivationLimit(account.accountAccess.plan, account.accountAccess.status)
    const registeredAddonIds = runtimeRegistry.map((entry) => entry.id)
    const standardAddonIds = getEligibleStandardAddonIds(runtimeRegistry)
    const adminClient = createSupabaseAdminClient()
    const { data, error } = await adminClient.rpc('set_workspace_addon_activation_with_limit_v1', {
      p_owner_id: auth.user.id,
      p_actor_id: auth.user.id,
      p_company_id: parsed.data.workspaceId,
      p_addon_id: addon.id,
      p_enabled: parsed.data.enabled,
      p_activation_limit: limit,
      p_registered_addon_ids: registeredAddonIds,
      p_standard_addon_ids: standardAddonIds,
    })

    if (error) throw error
    const result = data as { ok?: boolean; code?: string; enabled?: boolean } | null
    if (result?.code === 'addon_activation_limit_reached') {
      return NextResponse.json({ error: result.code }, { status: 409 })
    }
    if (!result?.ok || result.enabled !== parsed.data.enabled) throw new Error('activation_not_persisted')

    return NextResponse.json({ activation: { addonId: addon.id, enabled: parsed.data.enabled } }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[addons] activation write failed', { message: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'addon_activation_failed' }, { status: 503 })
  }
}
