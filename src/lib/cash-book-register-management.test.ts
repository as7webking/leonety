import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const registerApi = readFileSync(new URL('../app/api/kassenbuch/registers/route.ts', import.meta.url), 'utf8')
const readApi = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const registry = readFileSync(new URL('./addons/registry.ts', import.meta.url), 'utf8')
const workflowTranslations = readFileSync(new URL('./cash-book-workflow-i18n.ts', import.meta.url), 'utf8')

test('register APIs use authenticated workspace context and guarded management RPCs', () => {
  assert.equal((registerApi.match(/getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/g) ?? []).length, 3)
  assert.match(registerApi, /cash_book_create_register_details_v1/)
  assert.match(registerApi, /cash_book_update_register_v1/)
  assert.match(registerApi, /cash_book_set_register_active_v1/)
  assert.match(readApi, /cash_book_get_register_balances_v1/)
  assert.match(readApi, /description, currency, active/)
})

test('UI supports register creation/editing, isolated currency balances, archive and explicit opening', () => {
  assert.match(page, /registerCreateTitle/)
  assert.match(page, /registerEditTitle/)
  assert.match(page, /closing_balance_minor/)
  assert.match(page, /archiveTarget/)
  assert.match(page, /register\.opening_date/)
  assert.match(page, /needsOpeningBalance/)
  assert.match(page, /openingConfirmed/)
  assert.match(page, /register\.has_entries/)
  assert.match(page, /cashBook\.currencyLocked/)
  assert.match(page, /trapFocusWithin/)
  assert.match(registry, /defaultEnabled: false/)
  assert.match(registry, /status: 'available'/)
})

test('register management copy is present for every supported locale', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = workflowTranslations.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of ['registerDescription', 'editRegister', 'archiveRegister', 'reactivateRegister', 'openingDate', 'openingBalance', 'currencyLocked']) {
      assert.ok(block.includes(`cashBook.${key}`), `${locale} is missing cashBook.${key}`)
    }
  }
})
