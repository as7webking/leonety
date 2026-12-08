import type { CashBookPrintModel } from './cash-book-print'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookCurrencyDigits } from './cash-book-money.ts'

export interface CashBookCsvLabels {
  company: string
  register: string
  currency: string
  periodStart: string
  periodEnd: string
  openingBalance: string
  totalIncome: string
  totalExpenses: string
  totalTransferIn: string
  totalTransferOut: string
  closingBalance: string
  income: string
  expenses: string
  date: string
  balance: string
  text: string
  receiptNumber: string
  receiptReference: string
  postingReference: string
  receiptDate: string
  externalReceiptNumber: string
  receiptDescription: string
  replacesReceipt: string
  receiptChangeReason: string
  correctionReference: string
  correctionReason: string
  attachments: string
  postingTimestamp: string
  classification: string
  registerIdentifier: string
  transferReference: string
  receiptStatus: string
  receiptStatusPresent: string
  receiptStatusMissing: string
}

export interface CashBookCsvOptions {
  delimiter?: ',' | ';'
  decimalSeparator?: '.' | ','
}

export function sanitizeCashBookCsvText(value: unknown) {
  const text = String(value ?? '')
  return /^[\u0000-\u0020]*[=+@-]/.test(text) ? `'${text}` : text
}

function csvCell(value: unknown, delimiter: ',' | ';') {
  const text = String(value ?? '')
  return new RegExp(`["${delimiter}\\r\\n]`).test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function decimalAmount(minor: number | string, currency: string, decimalSeparator: '.' | ',') {
  const value = BigInt(minor)
  const negative = value < BigInt(0)
  const absolute = negative ? -value : value
  const digits = cashBookCurrencyDigits(currency)
  const scale = BigInt(10) ** BigInt(digits)
  const whole = (absolute / scale).toString()
  if (!digits) return `${negative ? '-' : ''}${whole}`
  return `${negative ? '-' : ''}${whole}${decimalSeparator}${(absolute % scale).toString().padStart(digits, '0')}`
}

export function buildCashBookCsv(model: CashBookPrintModel, labels: CashBookCsvLabels, options: CashBookCsvOptions = {}) {
  const delimiter = options.delimiter ?? ','
  const decimalSeparator = options.decimalSeparator ?? '.'
  if (delimiter === ',' && decimalSeparator === ',') throw new Error('cash_book_csv_delimiter_ambiguous')
  const rows: unknown[][] = [[
    labels.income, labels.expenses, labels.date, labels.balance, labels.text,
    labels.postingReference, labels.postingTimestamp, labels.classification,
    labels.currency, labels.registerIdentifier, labels.transferReference,
    labels.receiptNumber, labels.receiptReference, labels.correctionReference,
    labels.correctionReason, labels.receiptDate,
    labels.externalReceiptNumber, labels.receiptDescription, labels.replacesReceipt,
    labels.receiptChangeReason, labels.attachments,
  ]]
  rows.unshift(
    [labels.company, sanitizeCashBookCsvText(model.workspaceName)],
    [labels.register, sanitizeCashBookCsvText(model.registerName)],
    [labels.currency, sanitizeCashBookCsvText(model.currency)],
    [labels.periodStart, model.periodStart],
    [labels.periodEnd, model.periodEnd],
    [labels.openingBalance, decimalAmount(model.openingBalanceMinor, model.currency, decimalSeparator)],
    [labels.totalIncome, decimalAmount(model.incomeTotalMinor, model.currency, decimalSeparator)],
    [labels.totalExpenses, decimalAmount(model.expenseTotalMinor, model.currency, decimalSeparator)],
    [labels.totalTransferIn, decimalAmount(model.transferInTotalMinor, model.currency, decimalSeparator)],
    [labels.totalTransferOut, decimalAmount(model.transferOutTotalMinor, model.currency, decimalSeparator)],
    [labels.closingBalance, decimalAmount(model.closingBalanceMinor, model.currency, decimalSeparator)],
    [],
  )
  for (const row of model.rows) {
    rows.push([
      row.incomeMinor === null ? '' : decimalAmount(row.incomeMinor, model.currency, decimalSeparator),
      row.expenseMinor === null ? '' : decimalAmount(row.expenseMinor, model.currency, decimalSeparator),
      row.date,
      decimalAmount(row.balanceMinor, model.currency, decimalSeparator),
      sanitizeCashBookCsvText(row.text),
      sanitizeCashBookCsvText(row.id),
      sanitizeCashBookCsvText(row.createdAt),
      sanitizeCashBookCsvText(row.kind),
      sanitizeCashBookCsvText(row.currency),
      sanitizeCashBookCsvText(row.registerId),
      sanitizeCashBookCsvText(row.transferId ?? ''),
      sanitizeCashBookCsvText(row.receiptNumber ?? ''),
      sanitizeCashBookCsvText(row.receiptReference ?? ''),
      sanitizeCashBookCsvText(row.correctionReference ?? ''),
      sanitizeCashBookCsvText(row.correctionReason ?? ''),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.receiptDate ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.externalReceiptNumber ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.description ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.supersedesReceiptId ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.changeReason ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptAttachments.join('; ')),
    ])
  }
  return `\ufeff${rows.map((row) => row.map((value) => csvCell(value, delimiter)).join(delimiter)).join('\r\n')}`
}

export function buildCashBookReceiptIndexCsv(model: CashBookPrintModel, labels: CashBookCsvLabels, options: CashBookCsvOptions = {}) {
  const delimiter = options.delimiter ?? ','
  const headers = [labels.registerIdentifier, labels.postingReference, labels.date, labels.postingTimestamp,
    labels.receiptNumber, labels.receiptReference, labels.externalReceiptNumber, labels.receiptDate,
    labels.receiptDescription, labels.replacesReceipt, labels.receiptChangeReason, labels.attachments,
    labels.receiptStatus, labels.correctionReference, labels.transferReference]
  const rows: unknown[][] = [headers]
  for (const row of model.rows) {
    const hasReceipt = Boolean(row.receiptNumber || row.receiptReference || row.receiptAttachments.length || row.receiptDocuments.length)
    rows.push([
      sanitizeCashBookCsvText(row.registerId), sanitizeCashBookCsvText(row.id), row.date,
      sanitizeCashBookCsvText(row.createdAt), sanitizeCashBookCsvText(row.receiptNumber ?? ''),
      sanitizeCashBookCsvText(row.receiptReference ?? ''),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.externalReceiptNumber ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.receiptDate ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.description ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.supersedesReceiptId ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.changeReason ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptAttachments.join('; ')),
      hasReceipt ? labels.receiptStatusPresent : labels.receiptStatusMissing,
      sanitizeCashBookCsvText(row.correctionReference ?? ''), sanitizeCashBookCsvText(row.transferId ?? ''),
    ])
  }
  rows.unshift(
    [labels.company, sanitizeCashBookCsvText(model.workspaceName)],
    [labels.register, sanitizeCashBookCsvText(model.registerName)],
    [labels.currency, sanitizeCashBookCsvText(model.currency)],
    [labels.periodStart, model.periodStart],
    [labels.periodEnd, model.periodEnd],
    [],
  )
  return `\ufeff${rows.map((row) => row.map((value) => csvCell(value, delimiter)).join(delimiter)).join('\r\n')}`
}
