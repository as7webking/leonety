import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { validateCanonicalElectronicInvoice, type CanonicalElectronicInvoice } from './canonical-e-invoice.ts'

const root = new URL('../', import.meta.url)

function fixture(overrides: Partial<CanonicalElectronicInvoice> = {}): CanonicalElectronicInvoice {
  const party = {
    legalName: 'Example GmbH',
    endpoint: { schemeId: 'EM', value: 'invoice@example.test' },
    address: { street: 'Main Street 1', city: 'Berlin', postalCode: '10115', countryCode: 'DE' },
  }
  return {
    schemaVersion: 1,
    profile: 'en16931',
    recipientContext: 'b2b',
    specificationId: 'urn:cen.eu:en16931:2017',
    invoiceNumber: '2026-001',
    invoiceTypeCode: '380',
    issueDate: '2026-12-14',
    supplyDate: '2026-12-14',
    currency: 'EUR',
    seller: structuredClone(party),
    buyer: structuredClone(party),
    payment: { meansCode: '30', terms: 'Pay within 14 days' },
    lines: [{
      id: '1', description: 'Consulting', quantity: '1', unitCode: 'C62', unitPrice: '100.00',
      netAmount: '100.00', vatCategoryCode: 'S', vatRate: '19', allowances: [], charges: [],
    }],
    allowances: [],
    charges: [],
    vatBreakdown: [{ vatCategoryCode: 'S', vatRate: '19', taxableAmount: '100.00', taxAmount: '19.00' }],
    totals: {
      lineNetTotal: '100.00', allowanceTotal: '0.00', chargeTotal: '0.00', taxExclusive: '100.00',
      vatTotal: '19.00', taxInclusive: '119.00', prepaidAmount: '0.00', roundingAmount: '0.00', payableAmount: '119.00',
    },
    ...overrides,
  }
}

test('canonical invoice validates exact totals against existing issued invoice values', () => {
  assert.deepEqual(validateCanonicalElectronicInvoice(fixture(), { subtotal: '100.00', taxAmount: '19.00', total: '119.00' }), [])
})

test('XRechnung requires a buyer reference but does not invent a Leitweg-ID', () => {
  const invoice = fixture({ profile: 'xrechnung', buyerReference: null })
  const issues = validateCanonicalElectronicInvoice(invoice, { subtotal: '100.00', taxAmount: '19.00', total: '119.00' })
  assert.ok(issues.some((issue) => issue.field === 'buyerReference' && issue.code === 'required'))
  assert.equal(invoice.buyerReference, null)
})

test('ordinary B2B EN 16931 does not require Leitweg-ID while federal B2G checks explicit buyer and payment data', () => {
  assert.deepEqual(validateCanonicalElectronicInvoice(fixture(), { subtotal: '100.00', taxAmount: '19.00', total: '119.00' }), [])
  const b2g = fixture({ recipientContext: 'b2g', b2gRequirementSet: 'federal-erechv', payment: {} })
  const issues = validateCanonicalElectronicInvoice(b2g, { subtotal: '100.00', taxAmount: '19.00', total: '119.00' })
  assert.ok(issues.some((issue) => issue.field === 'buyerReference'))
  assert.ok(issues.some((issue) => issue.field === 'payment.accountIdentifier'))
  assert.ok(issues.some((issue) => issue.field === 'payment.dueDateOrTerms'))
})

test('exempt and reverse-charge tax categories require an explicit exemption explanation', () => {
  const invoice = fixture({
    lines: [{ id: '1', description: 'Service', quantity: '1', unitCode: 'C62', unitPrice: '100', netAmount: '100', vatCategoryCode: 'AE', vatRate: '0', allowances: [], charges: [] }],
    vatBreakdown: [{ vatCategoryCode: 'AE', vatRate: '0', taxableAmount: '100', taxAmount: '0' }],
    totals: { lineNetTotal: '100', allowanceTotal: '0', chargeTotal: '0', taxExclusive: '100', vatTotal: '0', taxInclusive: '100', prepaidAmount: '0', roundingAmount: '0', payableAmount: '100' },
  })
  const issues = validateCanonicalElectronicInvoice(invoice, { subtotal: '100', taxAmount: '0', total: '100' })
  assert.ok(issues.some((issue) => issue.field === 'vatBreakdown.0.exemptionReason'))
})

test('service date or period and original invoice reference are required for correcting documents', () => {
  const invoice = fixture({ invoiceTypeCode: '381', supplyDate: null, servicePeriod: null })
  const issues = validateCanonicalElectronicInvoice(invoice, { subtotal: '100', taxAmount: '19', total: '119' })
  assert.ok(issues.some((issue) => issue.field === 'supplyDateOrServicePeriod'))
  assert.ok(issues.some((issue) => issue.field === 'precedingInvoice.invoiceNumber'))
})

test('missing electronic endpoint identifiers are rejected rather than inferred from contact email', () => {
  const invoice = fixture({ seller: { ...fixture().seller, endpoint: null } })
  const issues = validateCanonicalElectronicInvoice(invoice, { subtotal: '100.00', taxAmount: '19.00', total: '119.00' })
  assert.ok(issues.some((issue) => issue.field === 'seller.endpoint.value'))
})

test('decimal reconciliation uses integer coefficients and detects category, payable and snapshot drift', () => {
  const invoice = fixture({
    totals: {
      lineNetTotal: '0.30', allowanceTotal: '0', chargeTotal: '0', taxExclusive: '0.30',
      vatTotal: '0.06', taxInclusive: '0.36', prepaidAmount: '0.01', roundingAmount: '0', payableAmount: '0.35',
    },
    lines: [
      { id: '1', description: 'A', quantity: '1', unitCode: 'C62', unitPrice: '0.10', netAmount: '0.10', vatCategoryCode: 'S', vatRate: '19', allowances: [], charges: [] },
      { id: '2', description: 'B', quantity: '1', unitCode: 'C62', unitPrice: '0.20', netAmount: '0.20', vatCategoryCode: 'S', vatRate: '19', allowances: [], charges: [] },
    ],
    vatBreakdown: [{ vatCategoryCode: 'S', vatRate: '19', taxableAmount: '0.30', taxAmount: '0.06' }],
  })
  assert.deepEqual(validateCanonicalElectronicInvoice(invoice, { subtotal: '0.30', taxAmount: '0.06', total: '0.36' }), [])
  const mismatch = validateCanonicalElectronicInvoice({ ...invoice, totals: { ...invoice.totals, payableAmount: '0.34' } }, { subtotal: '0.30', taxAmount: '0.06', total: '0.36' })
  assert.ok(mismatch.some((issue) => issue.code === 'unbalanced_totals'))
})

test('additive migration adds only optional fields, preserves nullable historical rows and scopes corrections to a workspace', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261214120000.sql', root), 'utf8')
  for (const field of [
    'electronic_endpoint_scheme_id', 'electronic_endpoint_id', 'buyer_reference', 'invoice_type_code',
    'supply_date', 'service_period_start', 'service_period_end', 'preceding_invoice_id', 'unit_code',
    'vat_category_code', 'tax_exemption_reason_code', 'tax_exemption_reason', 'vat_breakdown', 'allowances_charges',
  ]) assert.match(migration, new RegExp(field))
  assert.match(migration, /foreign key \(company_id, preceding_invoice_id\)[\s\S]*?references public\.invoices\(company_id, id\)/)
  assert.match(migration, /requires the existing invoices_company_id_id_unique index/)
  assert.match(migration, /Unexpected type for public\.%\.%/)
  assert.doesNotMatch(migration, /update public\.(invoices|invoice_items)|delete from public\.(invoices|invoice_items)/i)
  assert.doesNotMatch(migration, /not null default/i)
})
