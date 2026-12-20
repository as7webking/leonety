import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { checkDisposableSchema } from './check-local-e2e-db.mjs'

// Require a separately initialized disposable project, never the linked app project.
const dir = process.env.E2E_SUPABASE_WORKDIR
if (!dir || process.env.E2E_CONFIRM_DISPOSABLE !== 'YES') {
  throw new Error('Set E2E_SUPABASE_WORKDIR and E2E_CONFIRM_DISPOSABLE=YES')
}
const config = readFileSync(resolve(dir, 'supabase/config.toml'), 'utf8')
if (!/^project_id\s*=\s*"leonety-e2e-[a-z0-9-]+"\s*$/m.test(config)
  || !/^\[api\][\s\S]*?^port\s*=\s*55321\s*$/m.test(config)
  || existsSync(resolve(dir, 'supabase/.temp/project-ref'))) {
  throw new Error('Expected an unlinked leonety-e2e-* project with API port 55321')
}
const status = JSON.parse(execFileSync('supabase', ['status', '--output', 'json', '--workdir', dir], {
  env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  encoding: 'utf8',
}))
if (status.API_URL !== 'http://127.0.0.1:55321' || !status.ANON_KEY || !status.SERVICE_ROLE_KEY) {
  throw new Error('Unexpected local Supabase endpoint or missing local keys')
}
checkDisposableSchema(dir, process.env.E2E_CONFIRM_DISPOSABLE)
const envPath = resolve('.env.e2e.local')
const previous = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : null
if (previous && (previous.E2E_SUPABASE_URL !== status.API_URL
  || previous.E2E_SUPABASE_SERVICE_ROLE_KEY !== status.SERVICE_ROLE_KEY
  || previous.E2E_TEST_EMAIL !== 'synthetic-e2e@example.invalid'
  || !previous.E2E_TEST_PASSWORD)) {
  throw new Error('Existing E2E environment does not match this local project; inspect it first')
}
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const email = 'synthetic-e2e@example.invalid'
const password = previous?.E2E_TEST_PASSWORD ?? randomBytes(32).toString('base64url')
// Never reset credentials for an existing account.
let user
if (previous) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } })
  const { data, error } = await client.auth.signInWithPassword({ email, password })
  if (error || !data.user) throw new Error('Existing synthetic account cannot sign in')
  user = data.user
} else {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error || !data.user) throw new Error('Synthetic account creation failed; inspect local Auth')
  user = data.user
}
const values = {
  E2E_TARGET: 'local', E2E_BASE_URL: 'http://127.0.0.1:3177',
  E2E_SUPABASE_URL: status.API_URL, E2E_SUPABASE_ANON_KEY: status.ANON_KEY,
  E2E_SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
  E2E_TEST_EMAIL: email, E2E_TEST_PASSWORD: password,
}
// Persist credentials before provisioning so a failed workspace step can be retried.
writeFileSync(envPath, Object.entries(values).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n', { mode: 0o600 })
// The database entitlement trigger remains authoritative. Never bypass it.
const names = ['E2E Synthetic Workspace A', 'E2E Synthetic Workspace B']
for (const name of names) {
  const { data, error } = await admin.from('companies').select('id')
    .eq('owner_id', user.id).eq('name', name).maybeSingle()
  if (error) throw new Error('Core schema unavailable; verify the isolated baseline')
  if (!data) {
    const { error: insertError } = await admin.from('companies').insert({
      owner_id: user.id, name, type: 'business', currency: 'EUR',
    })
    if (insertError) throw new Error('Workspace creation rejected; check baseline and account workspace limits')
  }
}
console.log('Synthetic account and two workspaces ready. Local credentials written to ignored .env.e2e.local')
