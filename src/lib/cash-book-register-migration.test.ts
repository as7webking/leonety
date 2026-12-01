import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261201120000.sql', import.meta.url), 'utf8')

test('register metadata migration is additive, owner-guarded and keeps currency fixed after ledger activity', () => {
  assert.match(migration, /^-- PREPARED:/)
  assert.match(migration, /add column description text not null default ''/i)
  assert.match(migration, /cash_book_update_register_v1/)
  assert.match(migration, /Cash-register currency cannot change after a posting/)
  assert.match(migration, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(migration, /cash_book_get_register_balances_v1/)
  assert.match(migration, /cash_book_assert_access\(p_company_id, false\)/)
  assert.match(migration, /cash_book_entries_require_opening_first/)
  assert.match(migration, /The confirmed opening balance must be the first register entry/)
  assert.match(migration, /revoke all on function public\.cash_book_update_register_v1[\s\S]*from public, anon, authenticated/i)
  assert.match(migration, /grant execute on function public\.cash_book_update_register_v1[\s\S]*to authenticated/i)
  assert.doesNotMatch(migration, /drop\s+(table|column)|delete\s+from|update\s+public\.cash_book_entries/i)
})
