import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { analyzeIncomingEInvoice, INCOMING_EINVOICE_MAX_XML_BYTES } from './incoming-e-invoice.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { getIncomingEInvoiceMessages } from './incoming-e-invoice-i18n.ts'

const fixture = new URL('./fixtures/kosit-01.01a-INVOICE_ubl.xml', import.meta.url)

test('analyses UBL using the pinned validator and extracts supplier, totals, lines and VAT', async () => {
  const analysis = analyzeIncomingEInvoice(new Uint8Array(await readFile(fixture)))
  assert.equal(analysis.detected.syntax, 'ubl-invoice')
  assert.equal(analysis.validation.valid, true)
  assert.ok(analysis.validation.ruleSets.length > 0)
  assert.ok(analysis.validation.schemas.length > 0)
  assert.ok(analysis.invoice.summary.seller.name)
  assert.ok(analysis.invoice.summary.number)
  assert.ok(analysis.invoice.lines.length > 0)
  assert.ok(/^[0-9a-f]{64}$/.test(analysis.sha256))
})

test('detects CII and extracts its transaction data without treating an invalid fixture as valid', () => {
  const cii = `<?xml version="1.0"?>
  <rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
    <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
    <rsm:ExchangedDocument><ram:ID>SYN-1</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20261215</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
    <rsm:SupplyChainTradeTransaction><ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>Test service</ram:Name></ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>10.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">1</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>10.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem><ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>Sample Seller</ram:Name></ram:SellerTradeParty></ram:ApplicableHeaderTradeAgreement><ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode></ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction>
  </rsm:CrossIndustryInvoice>`
  const analysis = analyzeIncomingEInvoice(new TextEncoder().encode(cii))
  assert.equal(analysis.detected.syntax, 'cii')
  assert.equal(analysis.invoice.summary.seller.name, 'Sample Seller')
  assert.equal(analysis.invoice.lines[0]?.description, 'Test service')
  assert.equal(analysis.validation.valid, false)
})

test('extracts embedded invoice XML from a bounded PDF fixture without claiming PDF/A conformance', () => {
  const cii = `<?xml version="1.0"?><rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"><rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext><rsm:ExchangedDocument><ram:ID>PDF-1</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20261215</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction><ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>PDF Test Seller</ram:Name></ram:SellerTradeParty></ram:ApplicableHeaderTradeAgreement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`
  const pdf = `%PDF-1.7\n1 0 obj << /Type /Catalog /Names << /EmbeddedFiles << /Names [(factur-x.xml) 2 0 R] >> >> >> endobj\n2 0 obj << /Type /Filespec /F (factur-x.xml) /UF (factur-x.xml) /EF << /F 3 0 R >> >> endobj\n3 0 obj << /Type /EmbeddedFile /Subtype /text#2Fxml /Length ${Buffer.byteLength(cii)} >> stream\n${cii}\nendstream\nendobj\ntrailer << /Root 1 0 R >>\n%%EOF`
  const analysis = analyzeIncomingEInvoice(new TextEncoder().encode(pdf))
  assert.equal(analysis.detected.syntax, 'cii')
  assert.equal(analysis.invoice.summary.seller.name, 'PDF Test Seller')
  assert.equal(analysis.validation.valid, false)
})

test('rejects DTD/entity declarations before accepting invoice data', async () => {
  const valid = await readFile(fixture, 'utf8')
  assert.throws(() => analyzeIncomingEInvoice(new TextEncoder().encode(`<!DOCTYPE invoice [<!ENTITY x "boom">]>${valid}`)), /xml_dtd_not_allowed/)
})

test('rejects oversized XML and non-invoice files', () => {
  assert.throws(() => analyzeIncomingEInvoice(new TextEncoder().encode(`<invoice>${'x'.repeat(INCOMING_EINVOICE_MAX_XML_BYTES)}`)), /xml_size_limit/)
  assert.throws(() => analyzeIncomingEInvoice(new TextEncoder().encode('not a document')), /unsupported_file_content/)
})

test('rejects excessively deep XML before recursive invoice traversal', () => {
  const deep = `${'<root>'.repeat(130)}${'</root>'.repeat(130)}`
  assert.throws(() => analyzeIncomingEInvoice(new TextEncoder().encode(deep)), /xml_complexity_limit/)
})

test('incoming invoice messages cover the same UI contract in all supported locales', () => {
  const locales = ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']
  const required = ['title', 'description', 'expenseDescription', 'upload', 'submit', 'valid', 'invalid', 'duplicate', 'open', 'expense', 'seller', 'number', 'date', 'due', 'currency', 'total', 'lines', 'vat', 'error', 'migration']
  for (const locale of locales) {
    const messages = getIncomingEInvoiceMessages(locale)
    for (const key of required) assert.ok(messages[key], `${locale}.${key}`)
  }
})
