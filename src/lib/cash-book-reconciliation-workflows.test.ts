import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const readApi = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
const countApi = readFileSync(new URL('../app/api/kassenbuch/reconciliations/route.ts', import.meta.url), 'utf8')
const adjustmentApi = readFileSync(new URL('../app/api/kassenbuch/reconciliation-adjustments/route.ts', import.meta.url), 'utf8')
const closeApi = readFileSync(new URL('../app/api/kassenbuch/periods/route.ts', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const print = readFileSync(new URL('../components/cash-book/cash-book-reconciliation-print-document.tsx', import.meta.url), 'utf8')
const translations = readFileSync(new URL('./cash-book-workflow-i18n.ts', import.meta.url), 'utf8')

test('cash-count and close APIs use the authenticated workspace and guarded database RPCs', () => {
  assert.match(countApi, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/)
  assert.match(countApi, /cash_book_reconcile_v1/)
  assert.match(countApi, /countedBalanceMinor: z\.union\(\[[\s\S]*?z\.number\(\)\.int\(\)\.safe\(\)\.nonnegative\(\)[\s\S]*?z\.string\(\)/)
  assert.match(closeApi, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/)
  assert.match(closeApi, /cash_book_close_period_v2/)
  assert.match(adjustmentApi, /cash_book_adjust_reconciliation_v1/)
  assert.match(adjustmentApi, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/)
  assert.match(readApi, /cash_book_reconciliations/)
  assert.match(readApi, /cash_book_period_closures/)
  assert.match(readApi, /PGRST205/)
})

test('UI records differences without ledger adjustment and offers daily/monthly immutable history', () => {
  assert.match(page, /saveCashCount/)
  assert.match(page, /countDifference/)
  assert.match(page, /cashBook\.countNoAdjustment/)
  assert.match(page, /saveReconciliationAdjustment/)
  assert.match(page, /reconciliation-adjustments/)
  assert.match(page, /cashBook\.dailyClose/)
  assert.match(page, /cashBook\.monthlyClose/)
  assert.match(page, /cashBook\.closingHistory/)
  assert.match(page, /printReconciliationId/)
  assert.match(print, /expectedBalanceMinor/)
  assert.match(print, /countedBalanceMinor/)
  assert.match(print, /discrepancyMinor/)
  assert.match(print, /responsibleUser/)
})

test('all supported locales cover cash counts, differences, closing history and reconciliation states', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = translations.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of [
      'countTitle', 'countDate', 'countedAmount', 'expectedAmount', 'discrepancy', 'discrepancyReason',
      'saveCount', 'countHistory', 'printCount', 'countNoAdjustment', 'dailyClose', 'monthlyClose',
      'closingHistory', 'periodIncome', 'periodExpenses', 'reconciliationStatus', 'notReconciled',
      'reconciliationMatched', 'reconciliationDifference',
      'postReconciliationAdjustment', 'adjustmentDate', 'adjustmentDescription', 'adjustmentReason', 'adjustmentPosted', 'linkedEntry',
    ]) assert.ok(block.includes(`cashBook.${key}`), `${locale} missing cashBook.${key}`)
  }
})
