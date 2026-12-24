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

// Dimensions in points; Word page dimensions use twentieths of a point.
const page = { width: 595.28, height: 841.89, margin: 40 }
const widths = [36, 14, 18, 12, 20]
const typography = {
  title: { size: 21, before: 0, after: 10 },
  heading: { size: 10, before: 9, after: 3 },
  total: { size: 13, before: 4, after: 10 },
  body: { size: 10, before: 0, after: 0 },
}

async function pdf(documents: Block[][]) {
  const [{ default: pdfMake }, { default: fonts }] = await Promise.all([
    import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts'),
  ])
  pdfMake.addVirtualFileSystem(fonts)
  const content = documents.flatMap((blocks, index) => blocks.map((block): Content => {
    if ('rows' in block) return {
      layout: 'lightHorizontalLines', margin: [0, 10, 0, 10],
      table: { headerRows: 1, widths: widths.map(width => width + '%'), body: block.rows.map((row, i) =>
        row.map((text, col) => ({ text, bold: !i, alignment: col ? 'right' : 'left' }))) },
    }
    const style = typography[block.style ?? 'body']
    return { text: block.text, bold: Boolean(block.style), fontSize: style.size,
      margin: [0, style.before, 0, style.after], pageBreak: index && block.style === 'title' ? 'before' : undefined }
  }))
  return pdfMake.createPdf({
    pageSize: 'A4', pageMargins: page.margin, content, defaultStyle: { fontSize: 10, lineHeight: 1.2, color: '#16253b' },
  }).getBlob()
}

async function word(documents: Block[][]) {
  const { BorderStyle, Document, Paragraph, TextRun, Table, TableCell, TableRow, Packer, WidthType, TableLayoutType } = await import('docx')
  const none = { style: BorderStyle.NONE, size: 0 }
  const margin = page.margin * 20
  const children = documents.flatMap((blocks, index) => blocks.map(block => {
    if ('rows' in block) return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      columnWidths: widths.map(width => Math.round((page.width - 2 * page.margin) * width / 5)),
      borders: { top: none, bottom: none, left: none, right: none, insideVertical: none,
        insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: 'AAAAAA' } },
      margins: { top: 40, bottom: 40, left: 80, right: 80 },
      rows: block.rows.map((row, i) => new TableRow({
        tableHeader: !i,
        children: row.map((text, col) => new TableCell({
          width: { size: widths[col], type: WidthType.PERCENTAGE },
          children: text.split(/\r?\n/).map(value => new Paragraph({
            alignment: col ? 'right' : 'left', children: [new TextRun({ text: value, bold: !i, size: 20 })],
          })),
        })),
      })),
    })
    const style = typography[block.style ?? 'body']
    return new Paragraph({
      pageBreakBefore: index > 0 && block.style === 'title',
      spacing: { before: style.before * 20, after: style.after * 20 },
      children: block.text.split(/\r?\n/).map((text, i) => new TextRun({
        text, break: i ? 1 : undefined, bold: Boolean(block.style), color: '16253B',
        size: style.size * 2,
      })),
    })
  }))
  return Packer.toBlob(new Document({
    styles: { default: { document: {
      run: { font: 'Roboto', color: '16253B', size: 20 },
      paragraph: { spacing: { line: 288, after: 0 } },
    } } },
    sections: [{ children, properties: { page: {
      size: { width: Math.round(page.width * 20), height: Math.round(page.height * 20) },
      margin: { top: margin, bottom: margin, left: margin, right: margin },
    } } }],
  }))
}

async function* renderedPages(blob: Blob) {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href
  const task = pdfjs.getDocument({ data: await blob.arrayBuffer(), useWorkerFetch: false })
  try {
    const source = await task.promise
    for (let n = 1; n <= source.numPages; n++) {
      const sheet = await source.getPage(n)
      const viewport = sheet.getViewport({ scale: 2.5 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await sheet.render({ canvas, viewport }).promise
      const image = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(value => value ? resolve(value) : reject(new Error('Page encoding failed')), 'image/png'))
      canvas.width = canvas.height = 0
      sheet.cleanup()
      yield image
    }
  } finally {
    await task.destroy()
  }
}

// Anchor each rendered PDF page to the Word sheet, independent of installed fonts.
async function fixedWord(blob: Blob) {
  const { Document, Paragraph, ImageRun, Packer } = await import('docx')
  const children = []
  for await (const image of renderedPages(blob)) {
      children.push(new Paragraph({ pageBreakBefore: children.length > 0, children: [new ImageRun({
        type: 'png', data: await image.arrayBuffer(),
        transformation: { width: page.width * 4 / 3, height: page.height * 4 / 3 },
        floating: {
          horizontalPosition: { relative: 'page', offset: 0 },
          verticalPosition: { relative: 'page', offset: 0 },
          behindDocument: true,
        },
      })] }))
  }
  return Packer.toBlob(new Document({ sections: [{ children, properties: {
    page: { size: { width: Math.round(page.width * 20), height: Math.round(page.height * 20) } },
  } }] }))
}

async function printPages(blob: Blob) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;left:-10000px;width:210mm;height:297mm;border:0'
  frame.setAttribute('aria-hidden', 'true')
  document.body.append(frame)
  const urls: string[] = []
  const cleanup = () => {
    frame.remove()
    urls.forEach(url => URL.revokeObjectURL(url))
  }
  try {
    const doc = frame.contentDocument!
    const css = doc.createElement('style')
    css.textContent = '@page{size:A4;margin:0}body{margin:0}img{display:block;width:210mm;height:296.9mm}img+img{break-before:page}'
    doc.head.append(css)
    for await (const image of renderedPages(blob)) {
      const img = doc.createElement('img')
      img.src = URL.createObjectURL(image)
      urls.push(img.src)
      doc.body.append(img)
      await img.decode()
    }
    frame.contentWindow!.addEventListener('afterprint', cleanup, { once: true })
    frame.contentWindow!.print()
    setTimeout(cleanup, 300000)
  } catch (error) {
    cleanup()
    throw error
  }
}

export async function downloadInvoices(models: InvoiceDocumentModel[], format: 'pdf' | 'docx' | 'fixed' | 'print',
  locale: string, t: Translate, position: CurrencySymbolPosition) {
  const documents = models.map(model => invoiceBlocks(model, locale, t, position))
  if (format === 'print') return printPages(await pdf(documents))
  const blob = format === 'docx' ? await word(documents)
    : format === 'fixed' ? await fixedWord(await pdf(documents)) : await pdf(documents)
  const link = document.createElement('a')
  link.download = (models.length === 1 ? 'Invoice-' + models[0].invoiceNumber.replace(/[^\p{L}\p{N}_.-]/gu, '_') : 'Invoices')
    + (format === 'fixed' ? '-1-1.docx' : '.' + format)
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
