import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261207160000.sql', import.meta.url), 'utf8')
const writeApi = readFileSync(new URL('../app/api/kassenbuch/reconciliations/route.ts', import.meta.url), 'utf8')
const readApi = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const print = readFileSync(new URL('../components/cash-book/cash-book-reconciliation-print-document.tsx', import.meta.url), 'utf8')
const translations = readFileSync(new URL('./cash-book-workflow-i18n.ts', import.meta.url), 'utf8')

test('denomination migration is additive, guarded and leaves old manual reconciliation available', () => {
  assert.match(migration, /PREPARED/)
  assert.match(migration, /denomination_snapshot already exists; inspect schema drift/)
  assert.match(migration, /add column denomination_snapshot jsonb/)
  assert.match(migration, /cash_book_reconcile_v1\(uuid,uuid,date,bigint,text,text,text\)/)
  assert.match(migration, /create function public\.cash_book_reconcile_denominations_v1/)
  assert.match(migration, /cash_book_reconciliations_immutable/)
  assert.match(migration, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(migration, /cash_book_registers r[\s\S]*?for update/)
  assert.match(migration, /grant execute on function public\.cash_book_reconcile_denominations_v1[\s\S]*to authenticated/)
  assert.doesNotMatch(migration, /update\s+public\.cash_book_reconciliations|delete\s+from\s+public\.cash_book_reconciliations/i)
})

test('database RPC validates all EUR denominations and stores the same exact total as the immutable count', () => {
  assert.match(migration, /allowed_values constant bigint\[\] := array\[50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1\]/)
  assert.match(migration, /quantity_value > 9007199254740991/)
  assert.match(migration, /subtotal_value <> denomination_value \* quantity_value/)
  assert.match(migration, /counted_total <> p_counted_balance_minor::numeric/)
  assert.match(migration, /denomination_snapshot = canonical_snapshot/)
  assert.match(migration, /denomination_snapshot\s*\) values/)
})

test('API verifies totals before persistence and reads legacy manual counts if the additive column is absent', () => {
  assert.match(writeApi, /validateCashDenominationSnapshot/)
  assert.match(writeApi, /validated\.countedBalanceMinor !== countedBalanceMinor/)
  assert.match(writeApi, /cash_book_reconcile_denominations_v1/)
  assert.match(readApi, /denomination_snapshot/)
  assert.match(readApi, /denominationColumnMissing/)
  assert.match(readApi, /denominationCountingAvailable/)
})

test('UI retains manual entry, gates denomination mode on persistence, and exposes count details in history and print', () => {
  assert.match(page, /denominationCountingAvailable && denominationConfig/)
  assert.match(page, /type="number" min="0" step="1" inputMode="numeric"/)
  assert.match(page, /countCashDenominations/)
  assert.match(page, /countedAmount/)
  assert.match(page, /denomination_snapshot\.denominations/)
  assert.match(print, /denominationSnapshot/)
  assert.match(print, /subtotalMinor/)
})

test('denomination count controls and printable record labels are localized in every supported locale', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = translations.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of ['countByDenominations', 'banknotes', 'coins', 'quantity', 'subtotal', 'denominationSnapshot', 'invalidDenominationQuantity']) {
      assert.ok(block.includes(`cashBook.${key}`), `${locale} missing cashBook.${key}`)
    }
  }
})
