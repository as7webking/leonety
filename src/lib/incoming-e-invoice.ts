import { createHash } from 'node:crypto'
import {
  decodeXml,
  detect,
  isPdf,
  parseXml,
  summarize,
  validateInvoice,
  type Detection,
  type InvoiceSummary,
  type ValidationResult,
  type XNode,
} from '@sweberdev/summand'

export const INCOMING_EINVOICE_MAX_BYTES = 15 * 1024 * 1024
export const INCOMING_EINVOICE_MAX_XML_BYTES = 5 * 1024 * 1024
export const INCOMING_EINVOICE_BUCKET = 'incoming-e-invoices'

export type IncomingInvoiceLine = {
  id?: string
  description?: string
  quantity?: string
  unitCode?: string
  unitPrice?: string
  netAmount?: string
  vatCategoryCode?: string
  vatRate?: string
}

export type IncomingInvoiceVatRow = {
  category?: string
  rate?: string
  taxableAmount?: string
  taxAmount?: string
}

export type IncomingInvoiceData = {
  summary: InvoiceSummary
  sellerAddress: string[]
  dueDate?: string
  lines: IncomingInvoiceLine[]
  vatBreakdown: IncomingInvoiceVatRow[]
}

export type IncomingInvoiceAnalysis = {
  sha256: string
  detected: Detection
  validation: Pick<ValidationResult, 'valid' | 'ruleSets' | 'schemas' | 'errors' | 'warnings' | 'infos'>
  invoice: IncomingInvoiceData
  xml: string
}

function children(node: XNode, local: string) {
  return node.children.filter((child) => child.kind === 'element' && child.local === local)
}

function first(node: XNode | undefined, local: string): XNode | undefined {
  if (!node) return undefined
  if (node.kind === 'element' && node.local === local) return node
  for (const child of node.children) {
    const found = first(child, local)
    if (found) return found
  }
  return undefined
}

function all(node: XNode, local: string): XNode[] {
  const found: XNode[] = []
  if (node.kind === 'element' && node.local === local) found.push(node)
  for (const child of node.children) found.push(...all(child, local))
  return found
}

function value(node: XNode | undefined): string | undefined {
  if (!node) return undefined
  if (node.kind === 'text') return node.value.trim() || undefined
  const result = node.children.map((child) => value(child) ?? '').join('').trim()
  return result || undefined
}

function childValue(node: XNode | undefined, local: string) {
  return value(node && children(node, local)[0])
}

function localDate(value: string | undefined, cii: boolean) {
  if (!value) return undefined
  if (cii && /^\d{8}$/.test(value)) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
  return value
}

function extractInvoice(doc: XNode, detected: Detection, summary: InvoiceSummary): IncomingInvoiceData {
  const cii = detected.syntax === 'cii'
  const lines: IncomingInvoiceLine[] = cii
    ? all(doc, 'IncludedSupplyChainTradeLineItem').map((line) => ({
        id: value(first(first(line, 'AssociatedDocumentLineDocument'), 'LineID')),
        description: value(first(first(line, 'SpecifiedTradeProduct'), 'Name')),
        quantity: value(first(first(line, 'SpecifiedLineTradeDelivery'), 'BilledQuantity')),
        unitCode: first(first(line, 'SpecifiedLineTradeDelivery'), 'BilledQuantity')?.attributes.find((a) => a.local === 'unitCode')?.value,
        unitPrice: value(first(first(first(line, 'SpecifiedLineTradeAgreement'), 'NetPriceProductTradePrice'), 'ChargeAmount')),
        netAmount: value(first(first(first(line, 'SpecifiedLineTradeSettlement'), 'SpecifiedTradeSettlementLineMonetarySummation'), 'LineTotalAmount')),
        vatCategoryCode: value(first(first(line, 'ApplicableTradeTax'), 'CategoryCode')),
        vatRate: value(first(first(line, 'ApplicableTradeTax'), 'RateApplicablePercent')),
      }))
    : all(doc, detected.syntax === 'ubl-creditnote' ? 'CreditNoteLine' : 'InvoiceLine').map((line) => {
        const quantity = first(line, detected.syntax === 'ubl-creditnote' ? 'CreditedQuantity' : 'InvoicedQuantity')
        const price = first(line, 'Price')
        const taxCategory = first(first(line, 'Item'), 'ClassifiedTaxCategory')
        return {
          id: childValue(line, 'ID'),
          description: value(first(first(line, 'Item'), 'Name')) || value(first(first(line, 'Item'), 'Description')),
          quantity: value(quantity),
          unitCode: quantity?.attributes.find((a) => a.local === 'unitCode')?.value,
          unitPrice: childValue(price, 'PriceAmount'),
          netAmount: childValue(line, 'LineExtensionAmount'),
          vatCategoryCode: childValue(taxCategory, 'ID'),
          vatRate: childValue(taxCategory, 'Percent'),
        }
      })

  const vatBreakdown: IncomingInvoiceVatRow[] = cii
    ? all(doc, 'ApplicableTradeTax').filter((tax) => ['ApplicableHeaderTradeSettlement', 'SpecifiedTradeSettlementHeaderMonetarySummation'].includes(tax.parent?.local ?? '')).map((tax) => ({
        category: childValue(tax, 'CategoryCode'), rate: childValue(tax, 'RateApplicablePercent'),
        taxableAmount: childValue(tax, 'BasisAmount'), taxAmount: childValue(tax, 'CalculatedAmount'),
      }))
    : all(doc, 'TaxSubtotal').map((tax) => ({
        category: value(first(first(tax, 'TaxCategory'), 'ID')),
        rate: value(first(first(tax, 'TaxCategory'), 'Percent')),
        taxableAmount: childValue(tax, 'TaxableAmount'), taxAmount: childValue(tax, 'TaxAmount'),
      }))

  const party = first(doc, 'SellerTradeParty') || first(doc, 'AccountingSupplierParty')
  const postal = first(party, cii ? 'PostalTradeAddress' : 'PostalAddress')
  const sellerAddress = postal ? all(postal, cii ? 'LineOne' : 'StreetName').map((n) => value(n) ?? '').filter(Boolean) : []
  const addressFields = cii ? ['LineTwo', 'CityName', 'PostcodeCode', 'CountryID'] : ['AdditionalStreetName', 'CityName', 'PostalZone', 'IdentificationCode']
  for (const field of addressFields) {
    const addressValue = childValue(postal, field)
    if (addressValue) sellerAddress.push(addressValue)
  }
  return {
    summary,
    sellerAddress,
    dueDate: cii ? localDate(value(first(doc, 'DueDateDateTime')), true) : localDate(value(first(doc, 'DueDate')), false),
    lines,
    vatBreakdown,
  }
}

function assertSafeXml(xml: string) {
  const bytes = Buffer.byteLength(xml, 'utf8')
  if (!bytes || bytes > INCOMING_EINVOICE_MAX_XML_BYTES) throw new Error('xml_size_limit')
  // The invoice formats need only predefined/numeric XML entities. Reject DTDs instead of
  // relying on parser-specific entity behavior; no external resource is ever resolved.
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new Error('xml_dtd_not_allowed')
  const markup = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g, '')
  let depth = 0
  let count = 0
  for (const match of markup.matchAll(/<\/?[A-Za-z_:][\w:.-]*(?:\s[^<>]*?)?\s*\/?>/g)) {
    const tag = match[0]
    if (tag.startsWith('</')) depth--
    else if (!tag.endsWith('/>')) depth++
    count++
    if (depth > 128 || count > 100_000) throw new Error('xml_complexity_limit')
  }
}

export function analyzeIncomingEInvoice(bytes: Uint8Array): IncomingInvoiceAnalysis {
  if (!bytes.byteLength || bytes.byteLength > INCOMING_EINVOICE_MAX_BYTES) throw new Error('file_size_limit')
  const pdf = isPdf(bytes)
  if (!pdf) {
    const rawXml = decodeXml(bytes)
    assertSafeXml(rawXml)
    if (!/^(?:\xef\xbb\xbf)?\s*(?:<\?xml\b|<[A-Za-z_:])/i.test(rawXml)) throw new Error('unsupported_file_content')
  }

  const validation = validateInvoice(bytes, { lang: 'en', includeXml: true })
  const xml = validation.xml
  if (!xml) throw new Error('invoice_xml_missing')
  assertSafeXml(xml)
  const doc = parseXml(xml)
  const detected = detect(doc)
  if (typeof detected === 'string') throw new Error('unsupported_invoice_format')
  if (!detected.profile.en16931 || detected.profile.id === 'unknown') throw new Error('unsupported_invoice_profile')
  const summary = summarize(doc, detected.syntax)
  const invoice = extractInvoice(doc, detected, summary)
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    detected,
    validation: {
      valid: validation.valid, ruleSets: validation.ruleSets, schemas: validation.schemas,
      errors: validation.errors, warnings: validation.warnings, infos: validation.infos,
    },
    invoice,
    xml,
  }
}

export function sanitizeIncomingInvoiceFilename(filename: string) {
  const normalized = filename.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-')
  return normalized.replace(/^[-.]+|[-.]+$/g, '').slice(0, 120) || 'incoming-invoice'
}
