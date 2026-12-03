import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261202120000.sql', import.meta.url), 'utf8')

test('activation guard migration fails closed when deployed authorization differs', () => {
  assert.match(migration, /cash_book_assert_access differs from the verified void-returning implementation/)
  assert.match(migration, /p\.prosecdef/)
  assert.match(migration, /p\.prorettype = 'void'::regtype/)
  assert.match(migration, /owner_id = auth\.uid\(\)/)
  assert.match(migration, /workspace_addon_activations/)
  assert.match(migration, /p_require_enabled and not exists/)
})

test('write authorization holds a share lock on addon activation through the cash-book transaction', () => {
  const accessCheck = migration.slice(migration.indexOf('create or replace function'), migration.indexOf('$function$;') + '$function$;'.length)
  assert.match(accessCheck, /if p_require_enabled then[\s\S]*from public\.workspace_addon_activations[\s\S]*for share;[\s\S]*else[\s\S]*from public\.workspace_addon_activations/)
  assert.match(accessCheck, /if p_require_enabled and not addon_enabled then/)
  assert.match(accessCheck, /returns void/)
  assert.doesNotMatch(accessCheck.split('else')[1] ?? '', /for share/)
  assert.doesNotMatch(migration, /grant execute|revoke all/i)
})
