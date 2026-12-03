import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261201140000.sql', import.meta.url), 'utf8')

test('cash count and period-history migration is additive, prepared and fails closed on drift', () => {
  assert.match(migration, /^-- PREPARED:/)
  assert.match(migration, /cash_book_reconciliations/)
  assert.match(migration, /cash_book_reconciliation_adjustments/)
  assert.match(migration, /cash_book_period_closures/)
  assert.match(migration, /Kassenbuch posting schema or protections differ/)
  assert.doesNotMatch(migration, /create\s+table\s+if\s+not\s+exists/i)
  assert.doesNotMatch(migration, /delete\s+from\s+public\.cash_book_entries|update\s+public\.cash_book_entries/i)
})

test('read policies use the deployed boolean helper, not the void authorization procedure', () => {
  assert.equal((migration.match(/using \(public\.cash_book_can_read_v1\(company_id\)\)/g) ?? []).length, 3)
  assert.doesNotMatch(migration, /using \(public\.cash_book_assert_access\(company_id, false\)\)/)
})

test('cash counts are exact, require reasons for differences and never change ledger rows', () => {
  const reconcile = migration.slice(migration.indexOf('create function public.cash_book_reconcile_v1'), migration.indexOf('create function public.cash_book_adjust_reconciliation_v1'))
  assert.match(reconcile, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(reconcile, /for update/)
  assert.match(reconcile, /expected_balance numeric/)
  assert.match(reconcile, /discrepancy := p_counted_balance_minor::numeric - expected_balance/)
  assert.match(reconcile, /A discrepancy reason is required/)
  assert.match(reconcile, /insert into public\.cash_book_reconciliations/)
  assert.doesNotMatch(reconcile, /update\s+public\.cash_book_entries|delete\s+from\s+public\.cash_book_entries|insert\s+into\s+public\.cash_book_entries/i)
})

test('discrepancy adjustment is an explicit, linked, authorized and idempotent posting', () => {
  const adjust = migration.slice(migration.indexOf('create function public.cash_book_adjust_reconciliation_v1'), migration.indexOf('create function public.cash_book_close_period_v2'))
  assert.match(adjust, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(adjust, /for update/)
  assert.match(adjust, /reconciliation\.discrepancy_minor > 0 then 'income' else 'expense'/)
  assert.match(adjust, /cash_book_entries/)
  assert.match(adjust, /cash_book_reconciliation_adjustments/)
  assert.match(adjust, /cash_book_assert_nonnegative/)
  assert.match(adjust, /This cash count already has a different adjustment/)
  assert.doesNotMatch(adjust, /update\s+public\.cash_book_entries|delete\s+from\s+public\.cash_book_entries/i)
})

test('daily/monthly closures persist immutable snapshots with exact totals and reconciliation state', () => {
  const close = migration.slice(migration.indexOf('create function public.cash_book_close_period_v2'), migration.indexOf('revoke all on function'))
  assert.match(close, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(close, /for update/)
  assert.match(close, /date_trunc\('month'/)
  assert.match(close, /cash_book_assert_nonnegative/)
  assert.match(close, /opening_balance_minor, income_total_minor, expense_total_minor, closing_balance_minor/)
  assert.match(close, /reconciliation_status/)
  assert.match(close, /update public\.cash_book_registers/)
  assert.match(migration, /before update or delete on public\.cash_book_reconciliations/)
  assert.match(migration, /before update or delete on public\.cash_book_reconciliation_adjustments/)
  assert.match(migration, /before update or delete on public\.cash_book_period_closures/)
  assert.match(migration, /grant execute on function public\.cash_book_close_period_v2[\s\S]*to authenticated/i)
  assert.match(migration, /revoke all on function public\.cash_book_close_period_v1[\s\S]*from public, anon, authenticated/i)
})
