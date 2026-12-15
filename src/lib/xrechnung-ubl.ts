import { createHash } from 'node:crypto'
import { ruleSetInfo, validateInvoice } from '@sweberdev/summand'
import {
  validateCanonicalElectronicInvoice,
  type CanonicalElectronicInvoice,
  type ExistingInvoiceTotals,
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
} from './canonical-e-invoice.ts'

export const XRECHNUNG_RELEASE = '3.0.2'
export const UBL_RELEASE = '2.1'
export const EN16931_RULES_RELEASE = '1.3.16'
export const XRECHNUNG_RULES_RELEASE = '2.6.0'
export const XRECHNUNG_CUSTOMIZATION_ID =
  'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0'
export const XRECHNUNG_PROFILE_ID = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0'

const UBL_INVOICE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'
const UBL_CREDIT_NOTE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2'
const CAC_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2'
const CBC_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2'

export interface XRechnungFinding {
  id: string
  severity: 'error' | 'warning' | 'info'
  message: string
  location?: string
}

export interface XRechnungValidation {
  valid: boolean
  syntax: string | null
  profile: string | null
  specificationVersion: typeof XRECHNUNG_RELEASE
  rules: Array<{ id: string; version: string }>
  schemas: Array<{ id: string; version: string }>
  findings: XRechnungFinding[]
}

export interface XRechnungArtifact {
  invoiceId: string
  workspaceId: string
  format: 'ubl-2.1'
  specificationVersion: typeof XRECHNUNG_RELEASE
  validationRulesVersion: {
    en16931: typeof EN16931_RULES_RELEASE
    xrechnung: typeof XRECHNUNG_RULES_RELEASE
  }
  xml: string
  xmlBytes: Uint8Array
  sha256: string
  validation: XRechnungValidation
  generatedAt: string
}

function escapeXml(value: string): string {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value)) {
    throw new Error('Invoice data contains a character that is not allowed in XML 1.0')
  }
  return value.replace(/[&<>"']/gu, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]!)
}

function element(name: string, value: string | number | null | undefined, attributes: Record<string, string> = {}): string {
  if (value === null || value === undefined || value === '') return ''
  const attrs = Object.entries(attributes).map(([key, attribute]) => ` ${key}="${escapeXml(attribute)}"`).join('')
  return `<cbc:${name}${attrs}>${escapeXml(String(value))}</cbc:${name}>`
}

function amount(value: string, currency: string): string {
  return element('Amount', value, { currencyID: currency })
}

function partyXml(party: CanonicalElectronicInvoice['seller']): string {
  const identification = party.identifier
    ? `<cac:PartyIdentification><cbc:ID>${escapeXml(party.identifier)}</cbc:ID></cac:PartyIdentification>`
    : ''
  const tradingName = party.tradingName
    ? `<cac:PartyName>${element('Name', party.tradingName)}</cac:PartyName>`
    : ''
  const vat = party.vatIdentifier
    ? `<cac:PartyTaxScheme>${element('CompanyID', party.vatIdentifier)}<cac:TaxScheme>${element('ID', 'VAT')}</cac:TaxScheme></cac:PartyTaxScheme>`
    : ''
  const tax = party.taxRegistrationIdentifier
    ? `<cac:PartyTaxScheme>${element('CompanyID', party.taxRegistrationIdentifier)}<cac:TaxScheme>${element('ID', 'FC')}</cac:TaxScheme></cac:PartyTaxScheme>`
    : ''
  const registration = party.legalRegistrationIdentifier
    ? `<cac:PartyLegalEntity>${element('RegistrationName', party.legalName)}${element('CompanyID', party.legalRegistrationIdentifier)}</cac:PartyLegalEntity>`
    : `<cac:PartyLegalEntity>${element('RegistrationName', party.legalName)}</cac:PartyLegalEntity>`
  const endpoint = party.endpoint
    ? element('EndpointID', party.endpoint.value, { schemeID: party.endpoint.schemeId })
    : ''
  const contact = party.contactName || party.telephone || party.email
    ? `<cac:Contact>${element('Name', party.contactName)}${element('Telephone', party.telephone)}${element('ElectronicMail', party.email)}</cac:Contact>`
    : ''
  const address = party.address
  return `<cac:Party>${endpoint}${identification}${tradingName}`
    + `<cac:PostalAddress>${element('StreetName', address.street)}${element('AdditionalStreetName', address.additionalStreet)}`
    + `${element('CityName', address.city)}${element('PostalZone', address.postalCode)}${element('CountrySubentity', address.subdivision)}`
    + `<cac:Country>${element('IdentificationCode', address.countryCode)}</cac:Country></cac:PostalAddress>`
    + `${vat}${tax}${registration}${contact}</cac:Party>`
}

function taxCategory(category: string, rate: string, reason?: string | null, reasonCode?: string | null): string {
  return `<cac:TaxCategory>${element('ID', category)}${element('Percent', rate)}`
    + `${element('TaxExemptionReasonCode', reasonCode)}${element('TaxExemptionReason', reason)}`
    + `<cac:TaxScheme>${element('ID', 'VAT')}</cac:TaxScheme></cac:TaxCategory>`
}

function allowanceChargeXml(entry: CanonicalElectronicInvoice['allowances'][number], currency: string, isCharge: boolean): string {
  return `<cac:AllowanceCharge>${element('ChargeIndicator', isCharge ? 'true' : 'false')}`
    + `${element('AllowanceChargeReasonCode', entry.reasonCode)}${element('AllowanceChargeReason', entry.reason)}`
    + `${amount(entry.amount, currency)}${taxCategory(entry.vatCategoryCode, entry.vatRate)}</cac:AllowanceCharge>`
}

function invoiceLineXml(invoice: CanonicalElectronicInvoice, line: CanonicalElectronicInvoice['lines'][number]): string {
  const quantityName = invoice.invoiceTypeCode === '381' ? 'CreditedQuantity' : 'InvoicedQuantity'
  const lineName = invoice.invoiceTypeCode === '381' ? 'CreditNoteLine' : 'InvoiceLine'
  const allowances = [
    ...line.allowances.map((entry) => allowanceChargeXml(entry, invoice.currency, false)),
    ...line.charges.map((entry) => allowanceChargeXml(entry, invoice.currency, true)),
  ].join('')
  return `<cac:${lineName}>${element('ID', line.id)}${element(quantityName, line.quantity, { unitCode: line.unitCode })}`
    + `${element('LineExtensionAmount', line.netAmount, { currencyID: invoice.currency })}${allowances}`
    + `<cac:Item>${element('Description', line.description)}${element('Name', line.description)}<cac:ClassifiedTaxCategory>${element('ID', line.vatCategoryCode)}`
    + `${element('Percent', line.vatRate)}<cac:TaxScheme>${element('ID', 'VAT')}</cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>`
    + `<cac:Price>${element('PriceAmount', line.unitPrice, { currencyID: invoice.currency })}`
    + `${element('BaseQuantity', '1', { unitCode: line.unitCode })}</cac:Price></cac:${lineName}>`
}

function buildXml(invoice: CanonicalElectronicInvoice): string {
  const isCreditNote = invoice.invoiceTypeCode === '381'
  if (isCreditNote && invoice.payment.dueDate) {
    throw new Error('CreditNote due dates are not supported by this UBL mapping')
  }
  const root = isCreditNote ? 'CreditNote' : 'Invoice'
  const rootNs = isCreditNote ? UBL_CREDIT_NOTE_NS : UBL_INVOICE_NS
  const typeName = isCreditNote ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'
  const supplyDate = invoice.supplyDate ? element('TaxPointDate', invoice.supplyDate) : ''
  const typeAndSupplyDate = isCreditNote
    ? `${supplyDate}${element(typeName, invoice.invoiceTypeCode)}`
    : `${element(typeName, invoice.invoiceTypeCode)}${supplyDate}`
  const totals = invoice.totals
  const dueDate = element('DueDate', invoice.payment.dueDate)
  const period = invoice.servicePeriod
    ? `<cac:InvoicePeriod>${element('StartDate', invoice.servicePeriod.start)}${element('EndDate', invoice.servicePeriod.end)}</cac:InvoicePeriod>`
    : ''
  const preceding = invoice.precedingInvoice
    ? `<cac:BillingReference><cac:InvoiceDocumentReference>${element('ID', invoice.precedingInvoice.invoiceNumber)}`
      + `${element('IssueDate', invoice.precedingInvoice.issueDate)}</cac:InvoiceDocumentReference></cac:BillingReference>`
    : ''
  const orderReference = invoice.purchaseOrderReference
    ? `<cac:OrderReference>${element('ID', invoice.purchaseOrderReference)}</cac:OrderReference>`
    : ''
  const headerAllowances = [
    ...invoice.allowances.map((entry) => allowanceChargeXml(entry, invoice.currency, false)),
    ...invoice.charges.map((entry) => allowanceChargeXml(entry, invoice.currency, true)),
  ].join('')
  const paymentMeans = invoice.payment.meansCode
    ? `<cac:PaymentMeans>${element('PaymentMeansCode', invoice.payment.meansCode)}${element('PaymentID', invoice.payment.paymentReference)}`
      + (invoice.payment.accountIdentifier
        ? `<cac:PayeeFinancialAccount>${element('ID', invoice.payment.accountIdentifier)}${element('Name', invoice.payment.accountName)}</cac:PayeeFinancialAccount>`
        : '')
      + `</cac:PaymentMeans>`
    : ''
  const paymentTerms = invoice.payment.dueDate || invoice.payment.terms
    ? `<cac:PaymentTerms>${element('Note', invoice.payment.terms)}</cac:PaymentTerms>`
    : ''
  const taxSubtotal = invoice.vatBreakdown.map((row) => `<cac:TaxSubtotal>${element('TaxableAmount', row.taxableAmount, { currencyID: invoice.currency })}`
    + `${element('TaxAmount', row.taxAmount, { currencyID: invoice.currency })}${taxCategory(row.vatCategoryCode, row.vatRate, row.exemptionReason, row.exemptionReasonCode)}</cac:TaxSubtotal>`).join('')
  const taxTotal = `<cac:TaxTotal>${element('TaxAmount', totals.vatTotal, { currencyID: invoice.currency })}${taxSubtotal}</cac:TaxTotal>`
  const monetaryTotal = `<cac:LegalMonetaryTotal>${element('LineExtensionAmount', totals.lineNetTotal, { currencyID: invoice.currency })}`
    + `${element('TaxExclusiveAmount', totals.taxExclusive, { currencyID: invoice.currency })}${element('TaxInclusiveAmount', totals.taxInclusive, { currencyID: invoice.currency })}`
    + `${element('AllowanceTotalAmount', totals.allowanceTotal, { currencyID: invoice.currency })}${element('ChargeTotalAmount', totals.chargeTotal, { currencyID: invoice.currency })}`
    + `${element('PrepaidAmount', totals.prepaidAmount, { currencyID: invoice.currency })}${element('PayableRoundingAmount', totals.roundingAmount, { currencyID: invoice.currency })}`
    + `${element('PayableAmount', totals.payableAmount, { currencyID: invoice.currency })}</cac:LegalMonetaryTotal>`
  const lineXml = invoice.lines.map((line) => invoiceLineXml(invoice, line)).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${rootNs}" xmlns:cac="${CAC_NS}" xmlns:cbc="${CBC_NS}">`
    + `${element('UBLVersionID', UBL_RELEASE)}${element('CustomizationID', XRECHNUNG_CUSTOMIZATION_ID)}${element('ProfileID', invoice.businessProcessType || XRECHNUNG_PROFILE_ID)}`
    + `${element('ID', invoice.invoiceNumber)}${element('IssueDate', invoice.issueDate)}${dueDate}${typeAndSupplyDate}`
    + `${element('DocumentCurrencyCode', invoice.currency)}${element('BuyerReference', invoice.buyerReference)}`
    + `${orderReference}${preceding}${period}`
    + `<cac:AccountingSupplierParty>${partyXml(invoice.seller)}</cac:AccountingSupplierParty>`
    + `<cac:AccountingCustomerParty>${partyXml(invoice.buyer)}</cac:AccountingCustomerParty>`
    + `${paymentMeans}${paymentTerms}${headerAllowances}${taxTotal}${monetaryTotal}${lineXml}</${root}>`
}

function pinnedRuleSetsAvailable(): boolean {
  const info = ruleSetInfo()
  return info.some((rule) => rule.id === 'en16931-ubl' && rule.version === EN16931_RULES_RELEASE)
    && info.some((rule) => rule.id === 'xrechnung-ubl' && rule.version === XRECHNUNG_RULES_RELEASE)
}

function assertNodeRuntime(): void {
  if (typeof window !== 'undefined' || typeof process === 'undefined' || !process.versions?.node) {
    throw new Error('XRechnung generation and validation are server-only Node.js operations')
  }
}

export function generateXRechnungUblArtifact(input: {
  invoiceId: string
  workspaceId: string
  invoice: CanonicalElectronicInvoice
  existingTotals: ExistingInvoiceTotals
  generatedAt?: string
}): XRechnungArtifact {
  assertNodeRuntime()
  const { invoice, existingTotals } = input
  if (!input.invoiceId || !input.workspaceId) throw new Error('Invoice and workspace identifiers are required')
  if (invoice.profile !== 'xrechnung') throw new Error('Only XRechnung profile snapshots are supported')
  if (invoice.specificationId !== XRECHNUNG_CUSTOMIZATION_ID) throw new Error('Unsupported XRechnung specification identifier')
  if (!pinnedRuleSetsAvailable()) throw new Error('Pinned XRechnung validation rules are unavailable')
  const canonicalIssues = validateCanonicalElectronicInvoice(invoice, existingTotals)
  if (canonicalIssues.length) throw new Error(`Canonical invoice validation failed: ${canonicalIssues.map((issue) => `${issue.field}:${issue.code}`).join(', ')}`)

  const xml = buildXml(invoice)
  const xmlBytes = Buffer.from(xml, 'utf8')
  const result = validateInvoice(xml, {
    schema: true,
    ruleSets: ['en16931-ubl@1.3.16', 'xrechnung-ubl@2.6.0'],
    lang: 'en',
  })
  const expectedRuleSetVersions = new Map(result.ruleSets.map((rules) => [rules.id, rules.version]))
  const rulesPinned = expectedRuleSetVersions.get('en16931-ubl') === EN16931_RULES_RELEASE
    && expectedRuleSetVersions.get('xrechnung-ubl') === XRECHNUNG_RULES_RELEASE
  const schemaApplied = result.schemas.some((schema) => schema.id === 'ubl-2.1')
  const valid = result.valid && (result.syntax === 'ubl-invoice' || result.syntax === 'ubl-creditnote')
    && result.profile?.id === 'xrechnung' && rulesPinned && schemaApplied
  const validation: XRechnungValidation = {
    valid,
    syntax: result.syntax ?? null,
    profile: result.profile?.id ?? null,
    specificationVersion: XRECHNUNG_RELEASE,
    rules: result.ruleSets.map(({ id, version }) => ({ id, version })),
    schemas: result.schemas.map(({ id, version }) => ({ id, version })),
    findings: [
      ...result.errors.map(({ id, severity, message, location }) => ({ id, severity, message, location })),
      ...result.warnings.map(({ id, severity, message, location }) => ({ id, severity, message, location })),
      ...result.infos.map(({ id, severity, message, location }) => ({ id, severity, message, location })),
    ],
  }
  if (!valid) throw new Error(`Generated XRechnung failed validation: ${validation.findings.filter((finding) => finding.severity === 'error').map((finding) => `${finding.id} ${finding.location ?? ''} ${finding.message}`).join('; ') || JSON.stringify({ syntax: result.syntax, profile: result.profile, rules: validation.rules, schemas: validation.schemas })}`)

  return {
    invoiceId: input.invoiceId,
    workspaceId: input.workspaceId,
    format: 'ubl-2.1',
    specificationVersion: XRECHNUNG_RELEASE,
    validationRulesVersion: { en16931: EN16931_RULES_RELEASE, xrechnung: XRECHNUNG_RULES_RELEASE },
    xml,
    xmlBytes,
    sha256: createHash('sha256').update(xmlBytes).digest('hex'),
    validation,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
  }
}

export function validateXRechnungUblXml(xml: string): XRechnungValidation {
  assertNodeRuntime()
  if (!pinnedRuleSetsAvailable()) throw new Error('Pinned XRechnung validation rules are unavailable')
  const result = validateInvoice(xml, {
    schema: true,
    ruleSets: ['en16931-ubl@1.3.16', 'xrechnung-ubl@2.6.0'],
    lang: 'en',
  })
  return {
    valid: result.valid
      && (result.syntax === 'ubl-invoice' || result.syntax === 'ubl-creditnote')
      && result.profile?.id === 'xrechnung'
      && result.ruleSets.some((rule) => rule.id === 'en16931-ubl' && rule.version === EN16931_RULES_RELEASE)
      && result.ruleSets.some((rule) => rule.id === 'xrechnung-ubl' && rule.version === XRECHNUNG_RULES_RELEASE)
      && result.schemas.some((schema) => schema.id === 'ubl-2.1'),
    syntax: result.syntax ?? null,
    profile: result.profile?.id ?? null,
    specificationVersion: XRECHNUNG_RELEASE,
    rules: result.ruleSets.map(({ id, version }) => ({ id, version })),
    schemas: result.schemas.map(({ id, version }) => ({ id, version })),
    findings: [
      ...result.errors.map(({ id, severity, message, location }) => ({ id, severity, message, location })),
      ...result.warnings.map(({ id, severity, message, location }) => ({ id, severity, message, location })),
      ...result.infos.map(({ id, severity, message, location }) => ({ id, severity, message, location })),
    ],
  }
}
