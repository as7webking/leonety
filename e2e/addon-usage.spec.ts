import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'

test.use({ trace: 'off', actionTimeout: 60000 })

test('starter owner shares one addon slot across two workspaces under restricted grants', async ({ page }) => {
  const env = process.env
  test.skip(env.E2E_TARGET !== 'local' || env.E2E_ALLOW_MUTATIONS !== 'YES'
    || (env.E2E_CASH_RELEASE !== 'YES' && env.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true')
    || env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' || env.E2E_BASE_URL !== 'http://127.0.0.1:3177'
    || env.E2E_TEST_EMAIL !== 'synthetic-e2e@example.invalid'
    || env.E2E_UNAUTHORIZED_EMAIL !== 'synthetic-unauthorized@example.invalid', 'Dedicated local fixtures only')
  test.setTimeout(240000)
  const client = () => createClient(env.E2E_SUPABASE_URL!, env.E2E_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const owner = createServerClient(env.E2E_SUPABASE_URL!, env.E2E_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => page.context().cookies(),
      setAll: cookies => page.context().addCookies(cookies.map(({ name, value }) => ({
        name, value, url: env.E2E_BASE_URL!,
      }))),
    },
  })
  const outsider = client()
  const { data: { user } } = await owner.auth.signInWithPassword({ email: env.E2E_TEST_EMAIL!, password: env.E2E_TEST_PASSWORD! })
  const other = await outsider.auth.signInWithPassword({ email: env.E2E_UNAUTHORIZED_EMAIL!, password: env.E2E_UNAUTHORIZED_PASSWORD! })
  expect(other.data.user?.id).toBeTruthy()
  const { data: companies } = await owner.from('companies').select('id').eq('owner_id', user!.id)
    .in('name', ['E2E Synthetic Workspace A', 'E2E Synthetic Workspace B']).order('name').throwOnError()
  expect(companies).toHaveLength(2)
  const ids = companies.map(c => c.id)
  const addonId = 'kassenbuch-de'
  const history = () => owner.from('workspace_addon_lifecycle').select('company_id,enabled,last_deactivated_at')
    .in('company_id', ids).eq('addon_id', addonId).throwOnError()
  const original = (await history()).data.filter(row => row.enabled)
  expect(original.length).toBeLessThanOrEqual(1)
  const patch = (workspaceId: string, enabled: boolean) => page.request.patch('/api/addons', {
    data: { workspaceId, addonId, enabled },
  })
  const check = async (used: number) => {
    for (const id of ids) {
      const res = await page.request.get('/api/addons?workspaceId=' + id)
      const body = await res.json()
      expect(res.status(), body.error).toBe(200)
      expect(body.activationUsage).toEqual({ used, limit: 1, remaining: 1 - used })
    }
  }
  await check(original.length)
  const fresh = await page.request.get('/api/addons?workspaceId=' + ids[1])
  const state = (await fresh.json()).activations.find((item: { addonId: string }) => item.addonId === addonId)
  expect(state).toMatchObject({ available: true, enabled: false, canOpen: false })
  try {
    if (original.length) expect((await patch(original[0].company_id, false)).status()).toBe(200)
    await check(0)
    // Keep B pristine for the first-activation SQL suite. Retry A concurrently.
    const [winner, otherWorkspace] = ids
    const responses = await Promise.all([patch(winner, true), patch(winner, true)])
    expect(responses.map(r => r.status())).toEqual([200, 200])
    const denied = await patch(otherWorkspace, true)
    expect(denied.status()).toBe(409)
    expect((await denied.json()).error).toBe('addon_activation_limit_reached')
    await check(1)
    expect((await history()).data.filter(row => row.enabled).map(row => row.company_id)).toEqual([winner])
    for (const table of ['workspace_addon_activations', 'workspace_addon_events', 'workspace_addon_lifecycle']) {
      expect((await outsider.from(table).select('company_id').in('company_id', ids).throwOnError()).data).toEqual([])
    }
    expect((await patch(winner, false)).status()).toBe(200)
    expect((await history()).data.find(row => row.company_id === winner)?.last_deactivated_at).toBeTruthy()
    await check(0)
  } finally {
    for (const row of (await history()).data) {
      if (row.enabled && row.company_id !== original[0]?.company_id) expect((await patch(row.company_id, false)).status()).toBe(200)
    }
    if (original.length) expect((await patch(original[0].company_id, true)).status()).toBe(200)
    await check(original.length)
  }
})
