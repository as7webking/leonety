import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

export async function seedLocalFixtures({ admin, url, anonKey, owner, values, envPath, previous }) {
  const check = ({ error, data }) => {
    if (error) throw new Error(`Synthetic fixture operation rejected (${error.code ?? 'unknown'}); inspect local schema`)
    return data
  }
  const save = () => writeFileSync(envPath,
    Object.entries(values).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n',
    { mode: 0o600 })
  if (url !== 'http://127.0.0.1:55321' || owner.email !== 'synthetic-e2e@example.invalid') {
    throw new Error('Expected the dedicated local synthetic owner')
  }
  // Local Auth can create a user without the profile required by Account & Security.
  check(await admin.from('profiles').upsert({
    id: owner.id, email: owner.email, full_name: 'E2E Synthetic Owner', currency: 'EUR',
  }, { onConflict: 'id', ignoreDuplicates: true }))
  const outsiderEmail = 'synthetic-unauthorized@example.invalid'
  const outsiderPassword = previous?.E2E_UNAUTHORIZED_PASSWORD ?? randomBytes(32).toString('base64url')
  values.E2E_UNAUTHORIZED_EMAIL = outsiderEmail
  values.E2E_UNAUTHORIZED_PASSWORD = outsiderPassword
  let outsider
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  if (previous?.E2E_UNAUTHORIZED_PASSWORD) {
    const result = await client.auth.signInWithPassword({ email: outsiderEmail, password: outsiderPassword })
    if (result.error || !result.data.user) throw new Error('Existing synthetic outsider cannot sign in')
    outsider = result.data.user
  } else {
    const result = await admin.auth.admin.createUser({ email: outsiderEmail, password: outsiderPassword, email_confirm: true })
    if (result.error || !result.data.user) throw new Error('Synthetic outsider creation failed; inspect local Auth')
    outsider = result.data.user
  }
  const outsiderLogin = await client.auth.signInWithPassword({ email: outsiderEmail, password: outsiderPassword })
  if (outsiderLogin.error || !outsiderLogin.data.user) throw new Error('Synthetic outsider cannot sign in')
  save()
  const workspace = async (ownerId, name, type) => {
    const existing = check(await admin.from('companies').select('id').eq('owner_id', ownerId).eq('name', name).maybeSingle())
    return existing?.id ?? check(await admin.from('companies')
      .insert({ owner_id: ownerId, name, type, currency: 'EUR' }).select('id').single()).id
  }
  const a = await workspace(owner.id, 'E2E Synthetic Workspace A', 'business')
  // Match the existing admin access payload. The workspace limit remains enforced.
  const access = check(await admin.from('app_access').select('id').eq('company_id', a).order('updated_at', { ascending: false }).limit(1).maybeSingle())
  const accessPayload = { tier: 'starter', manual_override: true, active: true, expires_at: null,
    created_by: owner.id, override_note: 'Synthetic local E2E fixture' }
  if (access) {
    const current = check(await admin.from('app_access').select('override_note').eq('id', access.id).single())
    if (current.override_note !== accessPayload.override_note) throw new Error('Refusing to overwrite non-fixture access')
    check(await admin.from('app_access').update(accessPayload).eq('id', access.id).select('id').single())
  } else {
    check(await admin.from('app_access').insert({ ...accessPayload, company_id: a }).select('id').single())
  }
  const b = await workspace(owner.id, 'E2E Synthetic Workspace B', 'personal')
  const other = await workspace(outsider.id, 'E2E Unauthorized Workspace', 'business')
  const ensure = async (table, match, payload) => {
    let query = admin.from(table).select('id')
    for (const [key, value] of Object.entries(match)) query = query.eq(key, value)
    const row = check(await query.maybeSingle())
    return row?.id ?? check(await admin.from(table).insert(payload).select('id').single()).id
  }
  for (const companyId of [a, b]) {
    const clientId = await ensure('clients', { company_id: companyId, name: 'E2E Synthetic Client' },
      { company_id: companyId, name: 'E2E Synthetic Client', email: 'client@example.invalid' })
    await ensure('products', { company_id: companyId, sku: 'E2E-SYNTHETIC' },
      { company_id: companyId, name: 'E2E Synthetic Product', sku: 'E2E-SYNTHETIC', currency: 'EUR', selling_price: 10 })
    await ensure('employees', { company_id: companyId, name: 'E2E Synthetic Employee' },
      { company_id: companyId, name: 'E2E Synthetic Employee', job_title: 'Test' })
    for (const table of ['incomes', 'expenses']) {
      await ensure(table, { company_id: companyId, description: `E2E Synthetic ${table}` }, {
        company_id: companyId, user_id: owner.id, description: `E2E Synthetic ${table}`,
        date: '2026-01-15', amount: 10, currency: 'EUR', workspace_currency: 'EUR', workspace_amount: 10,
      })
    }
    await ensure('time_entries', { company_id: companyId, description: 'E2E Synthetic Time' },
      { company_id: companyId, user_id: owner.id, description: 'E2E Synthetic Time', date: '2026-01-15', hours: 1 })
    await ensure('invoices', { company_id: companyId, invoice_number: 'E2E-DRAFT' },
      { company_id: companyId, client_id: clientId, invoice_number: 'E2E-DRAFT', currency: 'EUR', status: 'draft' })
  }
  // Check real user-scoped RLS, not the service role used for fixture creation.
  const rows = check(await client.from('companies').select('id').in('id', [a, b]))
  if (rows.length !== 0 || !check(await client.from('companies').select('id').eq('id', other)).length) {
    throw new Error('Synthetic workspace isolation failed')
  }
  const ownerClient = createClient(url, anonKey, { auth: { persistSession: false } })
  const login = await ownerClient.auth.signInWithPassword({ email: values.E2E_TEST_EMAIL, password: values.E2E_TEST_PASSWORD })
  if (login.error || !login.data.user) throw new Error('Synthetic owner cannot sign in')
  if (check(await ownerClient.from('companies').select('id').eq('id', other)).length) {
    throw new Error('Synthetic owner can read unauthorized workspace')
  }
  // Operational fixtures require an explicit local opt-in and the same RPC
  // authorization boundary used by the application server.
  if (process.env.E2E_SEED_KASSENBUCH === 'YES') {
    if (url !== 'http://127.0.0.1:55321' || process.env.LEONETY_DEPLOYMENT_ENV !== 'local'
      || process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true') {
      throw new Error('Local Kassenbuch runtime gate required')
    }
    const result = check(await admin.rpc('set_workspace_addon_activation_with_limit_v1', {
      p_owner_id: owner.id, p_actor_id: owner.id, p_company_id: a,
      p_addon_id: 'kassenbuch-de', p_enabled: true, p_activation_limit: 1,
      p_registered_addon_ids: ['kassenbuch-de'], p_standard_addon_ids: ['kassenbuch-de'],
    }))
    if (!result?.ok || !result.enabled) throw new Error('Local addon activation rejected')
    const registers = check(await ownerClient.from('cash_book_registers').select('id')
      .eq('company_id', a).eq('name', 'E2E Synthetic Register'))
    if (!registers.length) {
      const id = check(await ownerClient.rpc('cash_book_create_register_details_v1', {
        p_company_id: a, p_name: 'E2E Synthetic Register', p_description: 'Local test only', p_currency: 'EUR',
      }))
      check(await ownerClient.rpc('cash_book_post_entry_v2', {
        p_company_id: a, p_register_id: id, p_entry_kind: 'opening', p_entry_date: '2026-01-15',
        p_amount_minor: 50000, p_description: 'Explicit synthetic opening', p_receipt_number: null,
        p_receipt_reference: null, p_idempotency_key: 'e2e-synthetic-opening', p_opening_confirmed: true,
      }))
    }
  }
}
