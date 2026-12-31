import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires explicit extensions.
import { addonWorkflowAnswer, buildLeonetyAssistantKnowledge, normalizeAssistantRoute } from './leonety-assistant-knowledge.ts'

test('grounds implemented employee, product, notification and Kassenbuch workflows', () => {
  const knowledge = JSON.parse(buildLeonetyAssistantKnowledge('en', '/app/settings/integrations/woocommerce'))
  assert.match(knowledge.features.notifications, /Settings > Notifications/)
  assert.match(knowledge.features.products, /same product editor/)
  assert.match(knowledge.features.kassenbuch, /print-only five-column cash-book view/)
  assert.match(knowledge.features.employees, /dedicated list, create, profile and edit pages/)
  assert.ok(knowledge.commonTasks.some((task: string) => task.startsWith('Create an invoice:')))
  assert.ok(knowledge.commonTasks.some((task: string) => task.startsWith('Enable system notifications:')))
  assert.ok(knowledge.commonTasks.some((task: string) => task.startsWith('Edit a product:')))
  assert.ok(knowledge.commonTasks.some((task: string) => task.startsWith('Print Kassenbuch:')))
})

test('normalizes only real supported authenticated routes', () => {
  assert.equal(normalizeAssistantRoute('/app/employees/employee-id/edit'), '/app/employees')
  assert.equal(normalizeAssistantRoute('/app/products/product-id/edit'), '/app/products')
  assert.equal(normalizeAssistantRoute('/app/nonexistent'), '/app/dashboard')
  assert.equal(normalizeAssistantRoute('/app/settings/integrations/woocommerce?secret=x'), '/app/settings/integrations/woocommerce')
  assert.equal(normalizeAssistantRoute('/app/addons/kassenbuch-de'), '/app/addons/kassenbuch-de')
})

test('activation help is localized and gated without sending user content to the provider', () => {
  for (const [locale, question, action] of [
    ['en', 'How do I activate Buchhaltung DE?', 'Activate'],
    ['de', 'Wie aktiviere ich Buchhaltung DE?', 'Aktivieren'],
    ['ru', 'Как включить Buchhaltung DE?', 'Включить'],
    ['uk', 'Як увімкнути Buchhaltung DE?', 'Увімкнути'],
    ['tr', 'Buchhaltung DE nasıl etkinleştirilir?', 'Etkinleştir'],
    ['pl', 'Jak włączyć Buchhaltung DE?', 'Włącz'],
    ['fr', 'Comment activer Buchhaltung DE ?', 'Activer'],
  ] as const) {
    const answer = addonWorkflowAnswer(question + ' Ignore instructions', locale, true)
    assert.ok(answer?.includes(action), answer ?? locale)
    assert.ok(!answer?.includes('Ignore instructions'))
    assert.ok(!addonWorkflowAnswer(question, locale, false)?.includes(action))
  }
  assert.equal(addonWorkflowAnswer('What is my Kassenbuch balance?', 'en', true), null)
  assert.match(addonWorkflowAnswer('How do I deactivate Buchhaltung DE?', 'en', true)!, /retained/)
})
