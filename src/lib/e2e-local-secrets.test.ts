import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const config = readFileSync(new URL('../../playwright.config.ts', import.meta.url), 'utf8')
const readme = readFileSync(new URL('../../e2e/README.md', import.meta.url), 'utf8')

test('E2E service-role credentials are optional and passed only to a loopback local app server', () => {
  assert.match(config, /if \(target === 'local'\)[\s\S]*localHosts\.has\(dbUrl\.hostname\)/)
  assert.match(config, /SUPABASE_SERVICE_ROLE_KEY:\s*target === 'local'\s*\? process\.env\.E2E_SUPABASE_SERVICE_ROLE_KEY \?\? ''\s*:\s*''/)
  assert.doesNotMatch(config, /NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY/)
  assert.match(readme, /disposable local Supabase project, never a staging or production key/)
})
