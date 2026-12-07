import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const postApi = readFileSync(new URL('../app/api/kassenbuch/entries/route.ts', import.meta.url), 'utf8')
const correctionApi = readFileSync(new URL('../app/api/kassenbuch/corrections/route.ts', import.meta.url), 'utf8')
const closeApi = readFileSync(new URL('../app/api/kassenbuch/periods/route.ts', import.meta.url), 'utf8')
const translations = readFileSync(new URL('./cash-book-workflow-i18n.ts', import.meta.url), 'utf8')

test('posting UI captures transaction date, posted timestamp, amount and separate receipt identity/reference', () => {
  assert.match(page, /type="date"[^\n]*entryDate/)
  assert.match(page, /formatPostedAt\(row\.entry\.createdAt/)
  assert.match(page, /receiptNumber: receiptNumber \|\| null/)
  assert.match(page, /receiptReference: receiptReference \|\| null/)
  assert.match(postApi, /cash_book_post_entry_v2/)
  assert.match(postApi, /p_receipt_number/)
})

test('period balance is computed from all chronological rows before visual sorting and pagination', () => {
  assert.match(page, /buildCashBookBalance\(domainRegister, domainEntries\)/)
  assert.match(page, /getCashBookPeriodBalance\(balance, fromDate, toDate\)/)
  assert.match(page, /const visibleRows = sortedRows\.slice/)
  assert.match(page, /periodRows\.filter/)
  assert.match(page, /cashBook\.periodOpening/)
  assert.match(page, /cashBook\.periodClosing/)
})

test('corrections use the atomic v2 RPC and period closure uses its guarded RPC', () => {
  assert.match(correctionApi, /cash_book_correct_entry_v2/)
  assert.match(correctionApi, /p_correction_reason/)
  assert.match(closeApi, /cash_book_close_period_v2/)
  assert.match(closeApi, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/)
  assert.match(page, /cashBook\.confirmClosePeriod/)
  assert.match(page, /cashBook\.posted/)
})

test('all seven locales provide posting, correction, search, pagination and closed-period feedback', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = translations.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of [
      'receiptNumber', 'search', 'sortDateOldest', 'sortDateNewest', 'sortAmountAsc', 'sortAmountDesc',
      'sortTitleAsc', 'sortTitleDesc', 'pageSize', 'pageStatus', 'periodOpening', 'periodClosing',
      'posted', 'closePeriod', 'confirmClosePeriod', 'periodClosed', 'invalidDate', 'negativeBalance', 'conflict',
      'balanceOutOfRange',
      'movementOwnerContribution', 'movementOwnerWithdrawal', 'movementCashToBank', 'movementCashFromBank',
      'movementDiscrepancyIncrease', 'movementDiscrepancyDecrease', 'ownerMovementReviewRequired', 'transferReferenceRequired',
    ]) assert.ok(block.includes(`cashBook.${key}`), `${locale} missing cashBook.${key}`)
  }
})
