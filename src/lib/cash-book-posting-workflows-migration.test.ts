import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261201130000.sql', import.meta.url), 'utf8')

test('posting workflow migration is prepared, additive and fails closed on schema drift', () => {
  assert.match(migration, /^-- PREPARED:/)
  assert.ok(migration.includes('add column receipt_number text'))
  assert.match(migration, /closed_through_date date/)
  assert.match(migration, /Kassenbuch schema drift detected/)
  assert.doesNotMatch(migration, /create\s+table\s+if\s+not\s+exists/i)
  assert.doesNotMatch(migration, /delete\s+from\s+public\.cash_book_entries|update\s+public\.cash_book_entries/i)
})

test('database date trigger enforces opening and closed-period boundaries for every insert path', () => {
  const dateGuard = migration.slice(migration.indexOf('create function public.cash_book_validate_entry_date'), migration.indexOf('create trigger cash_book_entries_validate_date'))
  assert.match(dateGuard, /cash_book_registers r[\s\S]*closed_through_date/)
  assert.match(dateGuard, /new\.entry_date < opening_date/)
  assert.match(dateGuard, /new\.entry_date <= closed_through/)
  assert.match(dateGuard, /Opening balances cannot be corrected/)
  const balanceCheck = migration.slice(migration.indexOf('create or replace function public.cash_book_assert_nonnegative'), migration.indexOf('create function public.cash_book_post_entry_v2'))
  assert.match(balanceCheck, /sum\(signed_minor\) over/)
  assert.match(balanceCheck, /balance_minor < 0/)
  assert.match(balanceCheck, /balance_minor > 9007199254740991/)
})

test('v2 posting and correction RPCs preserve authorization, atomic idempotency and immutable history', () => {
  for (const name of ['cash_book_post_entry_v2', 'cash_book_correct_entry_v2']) {
    const start = migration.indexOf(`create function public.${name}`)
    assert.notEqual(start, -1, `${name} exists`)
    const functionSql = migration.slice(start, migration.indexOf('$function$;', start) + '$function$;'.length)
    assert.match(functionSql, /cash_book_assert_access\(p_company_id, true\)/)
    assert.match(functionSql, /for update/)
    assert.match(functionSql, /receipt_number/)
    assert.match(functionSql, /cash_book_assert_nonnegative/)
    assert.doesNotMatch(functionSql, /update\s+public\.cash_book_entries|delete\s+from\s+public\.cash_book_entries/i)
  }
  const correction = migration.slice(migration.indexOf('create function public.cash_book_correct_entry_v2'), migration.indexOf('create function public.cash_book_close_period_v1'))
  assert.equal((correction.match(/insert into public\.cash_book_entries/gi) ?? []).length, 2)
  assert.match(correction, /reversal_key := btrim\(p_idempotency_key\) \|\| ':reversal'/)
  assert.match(correction, /replacement_key := btrim\(p_idempotency_key\) \|\| ':replacement'/)
})

test('period closure is monotonic, authorized and executable only by authenticated users', () => {
  const close = migration.slice(migration.indexOf('create function public.cash_book_close_period_v1'), migration.indexOf('revoke all on function'))
  assert.match(close, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(close, /for update/)
  assert.match(close, /Closed periods can only advance and cannot be reopened/)
  assert.match(migration, /grant execute on function public\.cash_book_close_period_v1[\s\S]*to authenticated/i)
  assert.match(migration, /revoke all on function public\.cash_book_close_period_v1[\s\S]*from public, anon, authenticated/i)
})
