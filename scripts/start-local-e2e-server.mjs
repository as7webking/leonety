import { spawn } from 'node:child_process'

const url = process.env.E2E_SUPABASE_URL
const base = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3177'
if (process.env.E2E_TARGET !== 'local' || url !== 'http://127.0.0.1:55321'
  || base !== 'http://127.0.0.1:3177' || !process.env.E2E_SUPABASE_ANON_KEY) {
  throw new Error('Require the dedicated local E2E endpoints and anon key')
}
const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'USER', 'CI']
  .filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]))
Object.assign(env, {
  NODE_ENV: 'development',
  __NEXT_PROCESSED_ENV: 'true',
  NEXT_PUBLIC_SITE_URL: base,
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.E2E_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? '',
  LEONETY_DEPLOYMENT_ENV: 'local',
  LEONETY_KASSENBUCH_DE_NONPRODUCTION: process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION ?? 'false',
})
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev',
  '--hostname', '127.0.0.1', '--port', '3177'], { env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 1))
