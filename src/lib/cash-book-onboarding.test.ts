import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const registerApi = readFileSync(new URL('../app/api/kassenbuch/registers/route.ts', import.meta.url), 'utf8')
const readApi = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
const translations = readFileSync(new URL('./cash-book-workflow-i18n.ts', import.meta.url), 'utf8')

test('first-time setup is workspace scoped and resumes from persisted register and ledger data', () => {
  assert.match(page, /registers\.length === 0 && currentCompany && !loading && !error/)
  assert.match(page, /setSelectedRegisterId\(\(current\) => \(result\.registers \?\? \[\]\)\.some/)
  assert.match(page, /needsOpeningBalance = Boolean\(balance && selectedRegister && !selectedRegister\.has_entries && balance\.rows\.length === 0\)/)
  assert.match(page, /const canPost = Boolean\(canOperate && selectedRegister\?\.active && !pending && !loading && !error\)/)
  assert.match(page, /setSelectedRegisterId\(''\)/)
  assert.match(readApi, /cash_book_registers/)
  assert.match(readApi, /cash_book_get_register_balances_v1/)
  assert.doesNotMatch(page, /localStorage.*setup|setup.*localStorage/i)
})

test('register creation does not fabricate opening values or post an opening record', () => {
  const createRegister = page.split('async function createRegister')[1]?.split('function openCreateRegister')[0] ?? ''
  assert.match(createRegister, /workspaceId: currentCompanyId, name: registerName, description: registerDescription, currency: registerCurrency/)
  assert.doesNotMatch(createRegister, /openingBalance|openingDate|openingConfirmed|\/entries/)
  assert.match(registerApi, /cash_book_create_register_details_v1/)
  assert.match(registerApi, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/)
})

test('opening balance requires user-entered date and amount plus explicit confirmation', () => {
  assert.match(page, /const \[entryDate, setEntryDate\] = useState\(''\)/)
  assert.match(page, /const \[amount, setAmount\] = useState\(''\)/)
  assert.match(page, /const \[openingConfirmed, setOpeningConfirmed\] = useState\(false\)/)
  assert.match(page, /openingConfirmed,\n\s*\}, scope\)/)
  assert.match(page, /needsOpeningBalance && !openingConfirmed/)
  assert.match(page, /setMessage\('setup_complete'\)/)
})

test('setup explanation and receipt-number behavior are localized in all seven locales', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = translations.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of [
      'firstSetupTitle', 'firstSetupDescription', 'firstSetupAction',
      'openingSetupTitle', 'openingSetupDescription', 'setupReceiptNumberNote', 'setupComplete',
    ]) {
      assert.ok(block.includes(`'cashBook.${key}':`), `${locale} is missing ${key}`)
    }
  }
  assert.match(page, /setupReceiptNumberNote/)
})
