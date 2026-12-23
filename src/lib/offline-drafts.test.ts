import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildOfflineDraftKey, buildOfflineInvoiceDraftKey, buildOfflineProductDraftKey, sanitizeOfflineDraftPayload, sanitizeOfflineInvoiceDraftPayload, sanitizeOfflineProductDraftPayload } from './offline-drafts.ts'

test('draft keys isolate user, workspace and form kind', () => {
  const first = buildOfflineDraftKey('user-a', 'workspace-a', 'income')
  assert.notEqual(first, buildOfflineDraftKey('user-b', 'workspace-a', 'income'))
  assert.notEqual(first, buildOfflineDraftKey('user-a', 'workspace-b', 'income'))
  assert.notEqual(first, buildOfflineDraftKey('user-a', 'workspace-a', 'expense'))
})

test('invoice parties stay independent of source edits and exclude profile and workspace metadata', () => {
  const sender = { legal_name: 'Alpha', legal_email: 'billing@example.test', full_name: 'Private' }
  const buyer = { id: 'one', city: 'Berlin', company_id: 'other' }
  const draft = sanitizeOfflineInvoiceDraftPayload({ parties: { sender, buyer } })
  sender.legal_name = 'Beta'
  buyer.city = 'Bonn'
  assert.equal(draft.parties?.sender.legal_name, 'Alpha')
  assert.equal(draft.parties?.buyer.city, 'Berlin')
  assert.equal(draft.parties?.sender.legal_email, 'billing@example.test')
  assert.ok(!JSON.stringify(draft.parties).includes('Private'))
  assert.ok(!JSON.stringify(draft.parties).includes('other'))
  const refreshed = sanitizeOfflineInvoiceDraftPayload({ parties: { sender, buyer } })
  assert.equal(refreshed.parties?.buyer.city, 'Bonn')
})

test('invoice draft identities isolate user, workspace and multiple local invoices', () => {
  const first = buildOfflineInvoiceDraftKey('user-a', 'workspace-a', 'local-a')
  assert.notEqual(first, buildOfflineInvoiceDraftKey('user-b', 'workspace-a', 'local-a'))
  assert.notEqual(first, buildOfflineInvoiceDraftKey('user-a', 'workspace-b', 'local-a'))
  assert.notEqual(first, buildOfflineInvoiceDraftKey('user-a', 'workspace-a', 'local-b'))
})

test('product draft identity is scoped to user, workspace and product', () => {
  const key = buildOfflineProductDraftKey('user-a', 'workspace-a', 'product-a')
  assert.notEqual(key, buildOfflineProductDraftKey('user-b', 'workspace-a', 'product-a'))
  assert.notEqual(key, buildOfflineProductDraftKey('user-a', 'workspace-b', 'product-a'))
  assert.notEqual(key, buildOfflineProductDraftKey('user-a', 'workspace-a', 'product-b'))
})

test('product offline draft retains allowlisted data and excludes credentials/foreign ownership', () => {
  const draft = sanitizeOfflineProductDraftPayload({ form: { name: 'Tea', sku: 'T1', image_url: 'https://example.com/a.jpg', access_token: 'secret' }, company_id: 'wrong', form_id: 'wrong' })
  assert.equal((draft.form as Record<string, unknown>).name, 'Tea')
  assert.equal((draft.form as Record<string, unknown>).access_token, undefined)
  assert.equal('company_id' in draft, false)
})

test('invoice local payload allowlists drafting fields and excludes finalization/payment data', () => {
  const invoice = sanitizeOfflineInvoiceDraftPayload({
    clientId: 'client-1',
    clientName: 'Selected client',
    quickClient: { id: 'local-client-1', name: 'Manual client', phone: '123', interestedIn: 'service', taxId: 'excluded' },
    items: [{ description: 'Consulting', quantity: 2, unit_price: 30, tax_rate: 19, unit: 'hours', line_total: 71.4, invoice_id: 'excluded' }],
    issueDate: '2026-10-11',
    dueDate: '',
    currency: 'EUR',
    taxCountry: 'DE',
    taxType: 'standard',
    notes: 'Draft note',
    paymentTerms: 'Pay in 14 days',
    invoice_number: 'MUST-NOT-BE-STORED',
    status: 'paid',
    payments: [{ amount: 60 }],
    access_token: 'secret',
    company_id: 'attacker-workspace',
  })
  assert.equal(invoice.clientId, 'client-1')
  assert.equal(invoice.items[0].description, 'Consulting')
  assert.equal(invoice.items[0].unit, 'hours')
  assert.equal(invoice.paymentTerms, 'Pay in 14 days')
  assert.equal('line_total' in invoice.items[0], false)
  assert.equal('invoice_number' in invoice, false)
  assert.equal('status' in invoice, false)
  assert.equal('payments' in invoice, false)
  assert.equal('access_token' in invoice, false)
  assert.equal('company_id' in invoice, false)
  assert.equal('taxId' in invoice.quickClient, false)
})

test('income and expense drafts retain only allowlisted form fields', () => {
  const income = sanitizeOfflineDraftPayload('income', {
    amount: '100',
    title: 'Project',
    note: 'Review',
    access_token: 'must-not-survive',
    company_id: 'must-come-from-current-context',
  })
  assert.equal(income.title, 'Project')
  assert.equal(income.note, 'Review')
  assert.equal('access_token' in income, false)
  assert.equal('company_id' in income, false)

  const expense = sanitizeOfflineDraftPayload('expense', {
    amount: '25',
    title: 'Office',
    password: 'must-not-survive',
  })
  assert.equal(expense.title, 'Office')
  assert.equal('password' in expense, false)
})

test('contract drafts exclude tax identifiers and force local draft status', () => {
  const contract = sanitizeOfflineDraftPayload('contract', {
    title: 'Service agreement',
    status: 'finalized',
    partyA: { name: 'Company A', street: 'Long Street', taxId: 'sensitive-a', taxNumber: 'sensitive-tax', vatId: 'sensitive-vat' },
    partyB: { name: 'Company B', address: 'Line 1\nLine 2', taxId: 'sensitive-b', registrationNumber: 'sensitive-registration' },
    document: { title: 'Agreement', clauses: [] },
    oauthToken: 'must-not-survive',
  })
  assert.equal(contract.status, 'draft')
  assert.equal('taxId' in (contract.partyA as Record<string, unknown>), false)
  assert.equal('taxId' in (contract.partyB as Record<string, unknown>), false)
  assert.equal((contract.partyA as Record<string, unknown>).street, 'Long Street')
  assert.equal((contract.partyB as Record<string, unknown>).address, 'Line 1\nLine 2')
  assert.equal('taxNumber' in (contract.partyA as Record<string, unknown>), false)
  assert.equal('vatId' in (contract.partyA as Record<string, unknown>), false)
  assert.equal('registrationNumber' in (contract.partyB as Record<string, unknown>), false)
  assert.equal('oauthToken' in contract, false)
})

test('offline drafts use IndexedDB and do not create a mutation queue', () => {
  const source = readFileSync(new URL('./offline-drafts.ts', import.meta.url), 'utf8')
  assert.match(source, /indexedDB/)
  assert.doesNotMatch(source, /localStorage/)
  assert.doesNotMatch(source, /supabase|fetch\(/i)
  assert.doesNotMatch(source, /mutation.?queue/i)
  assert.match(source, /invoiceDrafts/)
  assert.match(source, /sanitizeOfflineInvoiceDraftPayload/)
})
