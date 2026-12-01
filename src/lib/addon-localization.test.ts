import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookWorkflowDictionaries } from './cash-book-workflow-i18n.ts'

test('French Kassenbuch disabled-state copy uses localized addon terminology', () => {
  const message = cashBookWorkflowDictionaries.fr['cashBook.disabledReadOnly']

  assert.match(message, /^Ce module est désactivé\./)
  assert.doesNotMatch(message, /\baddon\b/i)
})
