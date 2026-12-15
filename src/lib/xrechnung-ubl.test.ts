import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import type { CanonicalElectronicInvoice } from './canonical-e-invoice.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { generateXRechnungUblArtifact, validateXRechnungUblXml, XRECHNUNG_CUSTOMIZATION_ID } from './xrechnung-ubl.ts'

function fixture(overrides: Partial<CanonicalElectronicInvoice> = {}): CanonicalElectronicInvoice {
  const party = {
    legalName: 'Example GmbH',
    identifier: 'DE123456789',
    vatIdentifier: 'DE123456789',
    taxRegistrationIdentifier: '12/345/67890',
    endpoint: { schemeId: 'EM', value: 'invoice@example.test' },
    address: { street: 'Main Street 1', city: 'Berlin', postalCode: '10115', countryCode: 'DE' },
    contactName: 'Billing Department',
    telephone: '+4930123456',
    email: 'invoice@example.test',
  }
  return {
    schemaVersion: 1,
    profile: 'xrechnung',
    recipientContext: 'b2b',
    specificationId: XRECHNUNG_CUSTOMIZATION_ID,
    businessProcessType: 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    invoiceNumber: '2026-001',
    invoiceTypeCode: '380',
    issueDate: '2026-12-14',
    supplyDate: '2026-12-14',
    currency: 'EUR',
    seller: structuredClone(party),
    buyer: structuredClone(party),
    buyerReference: 'AB-1234',
    payment: { meansCode: '30', dueDate: '2027-01-15', terms: 'Pay within 14 days', accountIdentifier: 'DE02120300000000202051' },
    lines: [{
      id: '1', description: 'Consulting & advisory', quantity: '1', unitCode: 'C62', unitPrice: '100.00',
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

const totals = { subtotal: '100.00', taxAmount: '19.00', total: '119.00' }

// KoSIT test-suite sample: https://github.com/itplr-kosit/xrechnung-testsuite/blob/master/src/test/business-cases/standard/01.01a-INVOICE_ubl.xml
test('accepts the official KoSIT UBL invoice fixture with the pinned validator', async () => {
  const xml = await readFile(new URL('./fixtures/kosit-01.01a-INVOICE_ubl.xml', import.meta.url), 'utf8')
  const result = validateXRechnungUblXml(xml)
  assert.equal(result.valid, true, JSON.stringify(result.findings))
  assert.equal(result.syntax, 'ubl-invoice')
  assert.equal(result.profile, 'xrechnung')
  assert.ok(result.schemas.some((schema) => schema.id === 'ubl-2.1'))
})

test('generates UBL and passes pinned XSD, EN 16931 and XRechnung validation', () => {
  const artifact = generateXRechnungUblArtifact({
    invoiceId: 'invoice-test-1', workspaceId: 'workspace-test-1', invoice: fixture(), existingTotals: totals,
    generatedAt: '2026-12-15T12:00:00.000Z',
  })
  assert.equal(artifact.validation.valid, true)
  assert.equal(artifact.validation.syntax, 'ubl-invoice')
  assert.equal(artifact.validation.profile, 'xrechnung')
  assert.deepEqual(artifact.validation.rules, [
    { id: 'en16931-ubl', version: '1.3.16' },
    { id: 'xrechnung-ubl', version: '2.6.0' },
  ])
  assert.ok(artifact.validation.schemas.some((schema) => schema.id === 'ubl-2.1'))
  assert.match(artifact.xml, /Consulting &amp; advisory/)
  assert.match(artifact.xml, /<cbc:DueDate>2027-01-15<\/cbc:DueDate>/)
  assert.equal(artifact.sha256.length, 64)
  assert.equal(Buffer.from(artifact.xmlBytes).toString('utf8'), artifact.xml)
  assert.equal(artifact.sha256, createHash('sha256').update(artifact.xmlBytes).digest('hex'))
  assert.equal(validateXRechnungUblXml(artifact.xml).valid, true)
})

test('rejects invalid canonical data before producing an artifact', () => {
  assert.throws(() => generateXRechnungUblArtifact({
    invoiceId: 'i', workspaceId: 'w',
    invoice: fixture({ buyerReference: null }), existingTotals: totals,
  }), /Canonical invoice validation failed/)
  assert.throws(() => generateXRechnungUblArtifact({
    invoiceId: 'i', workspaceId: 'w',
    invoice: fixture({ specificationId: 'urn:other' }), existingTotals: totals,
  }), /Unsupported XRechnung specification/)
  assert.throws(() => generateXRechnungUblArtifact({
    invoiceId: 'i', workspaceId: 'w',
    invoice: fixture({ seller: { ...fixture().seller, telephone: null } }), existingTotals: totals,
  }), /Canonical invoice validation failed: seller.telephone:required/)
  assert.throws(() => generateXRechnungUblArtifact({
    invoiceId: 'i', workspaceId: 'w',
    invoice: fixture({ vatBreakdown: [{ vatCategoryCode: 'S', vatRate: '19', taxableAmount: '100.00', taxAmount: '18.00' }] }),
    existingTotals: totals,
  }), /Canonical invoice validation failed: totals:unbalanced_totals/)
  assert.throws(() => generateXRechnungUblArtifact({
    invoiceId: 'i', workspaceId: 'w',
    invoice: fixture({
      lines: [{ ...fixture().lines[0], vatCategoryCode: 'ZZ' }],
      vatBreakdown: [{ vatCategoryCode: 'ZZ', vatRate: '19', taxableAmount: '100.00', taxAmount: '19.00' }],
    }),
    existingTotals: totals,
  }), /Generated XRechnung failed validation/)
})

test('real validator rejects malformed, wrong-profile and XSD-invalid XML fixtures', () => {
  assert.equal(validateXRechnungUblXml('<Invoice><cbc:ID>broken').valid, false)
  assert.equal(validateXRechnungUblXml('<!DOCTYPE Invoice [<!ENTITY x SYSTEM "file:///etc/passwd">]><Invoice>&x;</Invoice>').valid, false)
  const good = generateXRechnungUblArtifact({ invoiceId: 'i', workspaceId: 'w', invoice: fixture(), existingTotals: totals }).xml
  assert.equal(validateXRechnungUblXml(good.replace(XRECHNUNG_CUSTOMIZATION_ID, 'urn:other')).valid, false)
  assert.equal(validateXRechnungUblXml(good.replace('<cbc:PayableAmount currencyID="EUR">119.00</cbc:PayableAmount>', '<cbc:PayableAmount currencyID="EUR">120.00</cbc:PayableAmount>')).valid, false)
  const invalidSchema = validateXRechnungUblXml(good.replace('<cbc:UBLVersionID>2.1</cbc:UBLVersionID>', '<cbc:WrongVersion>2.1</cbc:WrongVersion>'))
  assert.equal(invalidSchema.valid, false)
  assert.ok(invalidSchema.findings.some((finding) => finding.id === 'SUM-XSD' && finding.severity === 'error'))
})

test('generates and validates UBL CreditNote with original invoice reference', () => {
  const creditNote = fixture({
    invoiceTypeCode: '381',
    payment: { meansCode: '30', terms: 'Pay within 14 days', accountIdentifier: 'DE02120300000000202051' },
    precedingInvoice: { invoiceId: 'original-1', invoiceNumber: '2026-000', issueDate: '2026-12-01' },
  })
  const artifact = generateXRechnungUblArtifact({ invoiceId: 'credit-1', workspaceId: 'workspace-test-1', invoice: creditNote, existingTotals: totals })
  assert.equal(artifact.validation.valid, true)
  assert.equal(artifact.validation.syntax, 'ubl-creditnote')
  assert.match(artifact.xml, /<cac:CreditNoteLine>/)
  assert.match(artifact.xml, /<cbc:CreditedQuantity unitCode="C62">1<\/cbc:CreditedQuantity>/)
})

test('generation rejects invalid XML characters instead of emitting malformed XML', () => {
  assert.throws(() => generateXRechnungUblArtifact({
    invoiceId: 'i', workspaceId: 'w',
    invoice: fixture({ lines: [{ ...fixture().lines[0], description: 'bad\u0001text' }] }), existingTotals: totals,
  }), /not allowed in XML 1.0/)
})
