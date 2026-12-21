import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const server = readFileSync(new URL('../../scripts/start-local-e2e-server.mjs', import.meta.url), 'utf8')
const seed = readFileSync(new URL('../../scripts/seed-local-e2e-fixtures.mjs', import.meta.url), 'utf8')

test('local server isolates Next environment and requires dedicated endpoints', () => {
  assert.match(server, /__NEXT_PROCESSED_ENV: 'true'/)
  assert.match(server, /url !== 'http:\/\/127\.0\.0\.1:55321'/)
  assert.doesNotMatch(server, /\.\.\.process\.env/)
})

test('cash fixtures require explicit opt-in and use authenticated posting RPCs', () => {
  assert.match(seed, /E2E_SEED_KASSENBUCH === 'YES'/)
  assert.match(seed, /ownerClient\.rpc\('cash_book_post_entry_v2'/)
  assert.doesNotMatch(seed, /from\('cash_book_entries'\)\.insert/)
})
