import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookWorkflowDictionaries } from './cash-book-workflow-i18n.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { addonFoundationDictionaries } from './addon-foundation-i18n.ts'

test('French Kassenbuch disabled-state copy uses localized addon terminology', () => {
  const message = cashBookWorkflowDictionaries.fr['cashBook.disabledReadOnly']

  assert.match(message, /^Ce module est désactivé\./)
  assert.doesNotMatch(message, /\baddon\b/i)
})

test('Kassenbuch date shortcuts are localized in every supported locale', () => {
  const keys = [
    'cashBook.periodPresets',
    'cashBook.presetToday',
    'cashBook.presetCurrentMonth',
    'cashBook.presetPreviousMonth',
  ] as const

  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    for (const key of keys) {
      assert.ok(cashBookWorkflowDictionaries[locale][key].trim(), `${locale} is missing ${key}`)
    }
  }
})

test('addon catalog lifecycle labels and metadata placeholders exist in every supported locale', () => {
  const keys = ['addons.status.unavailable', 'addons.status.restricted', 'addons.metadata', 'addons.activationLimitReached'] as const
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    for (const key of keys) {
      assert.ok(addonFoundationDictionaries[locale][key].trim(), `${locale} is missing ${key}`)
    }
    assert.match(addonFoundationDictionaries[locale]['addons.metadata'], /\{version\}/)
    assert.match(addonFoundationDictionaries[locale]['addons.metadata'], /\{author\}/)
  }
})
