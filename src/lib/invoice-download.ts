import type { Content } from 'pdfmake/interfaces'
import { formatCurrency, type CurrencySymbolPosition } from './currency'
import type { InvoiceDocumentModel, InvoiceDocumentPaymentMethod } from './invoice-document'

type Translate = (key: string) => string
type Block = { text: string; style?: 'title' | 'heading' | 'total' } | { rows: string[][] }

// Both formats consume the same frozen presentation and amounts as print.
function invoiceBlocks(model: InvoiceDocumentModel, locale: string, t: Translate, position: CurrencySymbolPosition): Block[] {
  const { seller, buyer, totals, payment, issuerProfile } = model
  const money = (amount: number) => formatCurrency(amount, model.currency, locale, position)
  const date = (value: string) => new Date(value + 'T00:00:00').toLocaleDateString(locale)
  const method = (value: InvoiceDocumentPaymentMethod) => t(value === 'cash' ? 'invoices.paymentCash'
    : value === 'card' ? 'invoices.paymentCard' : 'invoices.paymentBankTransfer')
  const blocks: Block[] = [{ text: t('invoices.documentTitle') + '  ' + model.invoiceNumber, style: 'title' }]
  function line(value?: string | null, label?: string) {
    if (value) blocks.push({ text: label ? label + ': ' + value : value })
  }
  if (model.showIssuer) {
    line(issuerProfile?.name)
    line(issuerProfile?.email)
  }
  if (seller.showDetails) {
    blocks.push({ text: seller.name, style: 'heading' })
    line(seller.legalForm)
    line(seller.address)
    if (!model.showIssuer || seller.email !== issuerProfile?.email) line(seller.email)
    line(seller.phone)
    if (seller.visibleFields?.taxNumber !== false) line(seller.taxNumber, t('contracts.party.taxNumber'))
    if (seller.visibleFields?.vatId !== false) line(seller.vatId, t('contracts.party.vatId'))
    line(seller.representative, t('workspaceLegal.representative'))
    line([seller.commercialRegister, seller.registrationNumber].filter(Boolean).join(' '), t('workspaceLegal.commercialRegister'))
    line(seller.registerCourt, t('workspaceLegal.registerCourt'))
    line(seller.professionalRegulatoryInfo)
    line(seller.additionalLegalText)
  }
  blocks.push({ text: t('invoices.client'), style: 'heading' })
  line(buyer.name)
  if (buyer.visibleFields.company) line(buyer.company)
  buyer.addressLines.forEach(address => line(address))
  if (buyer.visibleFields.email) line(buyer.email)
  if (buyer.visibleFields.phone) line(buyer.phone)
  if (buyer.visibleFields.taxNumber) line(buyer.taxNumber, t('contracts.party.taxNumber'))
  if (buyer.visibleFields.vatId) line(buyer.vatId, t('contracts.party.vatId'))
  blocks.push({ text: [
    t('invoices.issueDate') + ': ' + date(model.issueDate),
    model.dueDate && t('invoices.dueDate') + ': ' + date(model.dueDate),
    t('invoices.status.' + model.status),
  ].filter(Boolean).join('   ·   '), style: 'heading' })
  blocks.push({ rows: [
    ['common.description', 'invoices.quantity', 'invoices.price', 'invoices.tax', 'invoices.lineTotal'].map(key => t(key)),
    ...model.items.map(item => [
      item.description, [item.quantity, item.unit].filter(value => value != null).join(' '),
      money(item.unitPrice), item.taxRate + '%', money(item.lineTotal),
    ]),
  ] })
  line(money(totals.subtotal), t('invoices.subtotal'))
  line(money(totals.taxAmount), t('invoices.tax'))
  blocks.push({ text: t('invoices.total') + ': ' + money(totals.total) + '  ' + model.currency, style: 'total' })
  line(model.paymentTerms, t('invoiceSettings.paymentTerms'))
  line(model.notes, t('clients.notes'))
  if (payment.isPaid) {
    blocks.push({ text: t('invoices.payment'), style: 'heading' })
    if (payment.splitPayment && payment.allocations.length) {
      for (const part of payment.allocations) line([money(part.amount), part.reference].filter(Boolean).join(' · '), method(part.method))
    } else {
      line(method(payment.method), t('invoices.paymentMethod'))
      line(money(payment.amountPaid), t('invoices.amountPaid'))
    }
  }
  if (seller.showDetails && (seller.iban || seller.bankName || seller.accountHolder || seller.bic)) {
    blocks.push({ text: t('invoiceSettings.paymentDetails'), style: 'heading' })
    line(seller.accountHolder, t('invoiceSettings.accountHolder'))
    line(seller.bankName, t('invoiceSettings.bankName'))
    line(seller.iban, 'IBAN')
    line(seller.bic, 'BIC')
  }
  return blocks
}

async function pdf(documents: Block[][]) {
  const [{ default: pdfMake }, { default: fonts }] = await Promise.all([
    import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts'),
  ])
  pdfMake.addVirtualFileSystem(fonts)
  const content = documents.flatMap((blocks, index) => blocks.map((block): Content => {
    if ('rows' in block) return {
      layout: 'lightHorizontalLines', margin: [0, 10, 0, 10],
      table: { headerRows: 1, widths: ['*', 65, 80, 52, 86], body: block.rows.map((row, i) =>
        row.map((text, col) => ({ text, bold: !i, alignment: col ? 'right' : 'left' }))) },
    }
    return { ...block, pageBreak: index && block.style === 'title' ? 'before' : undefined }
  }))
  return pdfMake.createPdf({
    pageSize: 'A4', content, defaultStyle: { fontSize: 10, lineHeight: 1.2, color: '#16253b' },
    styles: {
      title: { bold: true, fontSize: 21, marginBottom: 10 },
      heading: { bold: true, marginTop: 9, marginBottom: 3 },
      total: { bold: true, fontSize: 13, marginTop: 4, marginBottom: 10 },
    },
  }).getBlob()
}

async function word(documents: Block[][]) {
  const { Document, Paragraph, TextRun, Table, TableCell, TableRow, Packer, WidthType } = await import('docx')
  const children = documents.flatMap((blocks, index) => blocks.map(block => {
    if ('rows' in block) return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      margins: { top: 70, bottom: 70, left: 70, right: 70 },
      rows: block.rows.map((row, i) => new TableRow({
        tableHeader: !i,
        children: row.map((text, col) => new TableCell({
          width: { size: [36, 14, 18, 12, 20][col], type: WidthType.PERCENTAGE },
          shading: i ? undefined : { fill: 'EAF0F7' },
          children: text.split(/\r?\n/).map(value => new Paragraph({
            alignment: col ? 'right' : 'left', children: [new TextRun({ text: value, bold: !i, size: 19 })],
          })),
        })),
      })),
    })
    return new Paragraph({
      pageBreakBefore: index > 0 && block.style === 'title',
      spacing: { before: block.style ? 160 : 0, after: 50 },
      children: block.text.split(/\r?\n/).map((text, i) => new TextRun({
        text, break: i ? 1 : undefined, bold: Boolean(block.style), color: '16253B',
        size: block.style === 'title' ? 40 : block.style === 'total' ? 26 : 20,
      })),
    })
  }))
  return Packer.toBlob(new Document({ sections: [{ children }] }))
}

export async function downloadInvoices(models: InvoiceDocumentModel[], format: 'pdf' | 'docx',
  locale: string, t: Translate, position: CurrencySymbolPosition) {
  const documents = models.map(model => invoiceBlocks(model, locale, t, position))
  const blob = await (format === 'pdf' ? pdf(documents) : word(documents))
  const link = document.createElement('a')
  link.download = (models.length === 1 ? 'Invoice-' + models[0].invoiceNumber.replace(/[^\p{L}\p{N}_.-]/gu, '_') : 'Invoices') + '.' + format
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
