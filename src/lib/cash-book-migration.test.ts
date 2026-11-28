import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261128120000.sql', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/api/kassenbuch/entries/route.ts', import.meta.url), 'utf8')
const server = readFileSync(new URL('./cash-book-server.ts', import.meta.url), 'utf8')
const registry = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')

test('Kassenbuch write migration is additive and fails closed against schema drift', () => {
  assert.match(migration, /^-- PREPARED:/)
  assert.match(migration, /cash_book_entries_append_only/)
  assert.match(migration, /cash_book_registers_identity/)
  assert.match(migration, /column_name = expected\.column_name/)
  assert.match(migration, /cash_book_assert_access[\s\S]*?p\.prosecdef/)
  assert.match(migration, /cash_book_assert_access\(uuid,boolean\)/)
  assert.match(migration, /cash_book_assert_nonnegative\(uuid,uuid\)/)
  assert.doesNotMatch(migration, /create\s+table|alter\s+table|drop\s+table/i)
  assert.match(migration, /Kassenbuch tables are missing; inspect production schema/i)
  assert.match(migration, /Kassenbuch table shape differs from the reviewed schema/i)
  assert.match(migration, /column_privileges/)
  assert.match(migration, /cash_book_entries_append_only/)
  assert.match(migration, /cash_book_registers_identity/)
})

test('cash posting RPCs serialize register writes and make retries idempotent', () => {
  const post = migration.slice(migration.indexOf('create function public.cash_book_post_entry_v1'), migration.indexOf('create function public.cash_book_correct_entry_v1'))
  assert.match(post, /perform public\.cash_book_assert_access\(p_company_id, true\)/)
  assert.match(post, /for update/)
  assert.match(post, /idempotency_key = btrim\(p_idempotency_key\)/)
  assert.ok(post.indexOf('if found then') < post.indexOf('Opening balance must be the first register entry'))
  assert.ok(post.indexOf('if found then') < post.indexOf("if not register_active then"))
  assert.match(post, /perform public\.cash_book_assert_nonnegative/)
  assert.match(migration, /grant execute on function public\.cash_book_post_entry_v1[\s\S]*?to authenticated/i)
  assert.match(migration, /revoke all on function public\.cash_book_post_entry_v1[\s\S]*?from public, anon/i)
})

test('corrections append a reversal and replacement atomically without updating history', () => {
  const correction = migration.slice(migration.indexOf('create function public.cash_book_correct_entry_v1'))
  assert.match(correction, /reversal_key := btrim\(p_idempotency_key\) \|\| ':reversal'/)
  assert.match(correction, /replacement_key := btrim\(p_idempotency_key\) \|\| ':replacement'/)
  assert.equal((correction.match(/insert into public\.cash_book_entries/gi) ?? []).length, 2)
  assert.match(correction, /perform public\.cash_book_assert_nonnegative/)
  assert.doesNotMatch(correction, /\bupdate\s+public\.cash_book_entries|\bdelete\s+from\s+public\.cash_book_entries/i)
})

test('page retries reuse the same idempotency key for unchanged posting data', () => {
  assert.match(page, /idempotencyRef = useRef\(new Map/)
  assert.match(page, /current\?\.signature === signature/)
  assert.match(page, /getIdempotencyKey\(scope, signature\)/)
  assert.match(api, /cash_book_post_entry_v1/)
})

test('planned addon route is present but all server access remains disabled until availability is approved', () => {
  assert.match(registry, /route: '\/app\/kassenbuch'/)
  assert.match(registry, /status: 'planned'/)
  assert.match(server, /addon\.status !== 'available' \|\| !addon\.route/)
  assert.match(server, /\.eq\('owner_id', authData\.user\.id\)/)
  assert.match(server, /workspace_addon_activations/)
  assert.doesNotMatch(server, /createSupabaseAdminClient|localStorage/)
})
