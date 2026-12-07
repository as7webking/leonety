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
}

export function sanitizeCashBookCsvText(value: unknown) {
  const text = String(value ?? '')
  return /^[\u0000-\u0020]*[=+@-]/.test(text) ? `'${text}` : text
}

function csvCell(value: unknown) {
  const text = String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function decimalAmount(minor: number | string, currency: string) {
  const value = BigInt(minor)
  const negative = value < BigInt(0)
  const absolute = negative ? -value : value
  const digits = cashBookCurrencyDigits(currency)
  const scale = BigInt(10) ** BigInt(digits)
  const whole = (absolute / scale).toString()
  if (!digits) return `${negative ? '-' : ''}${whole}`
  return `${negative ? '-' : ''}${whole}.${(absolute % scale).toString().padStart(digits, '0')}`
}

export function buildCashBookCsv(model: CashBookPrintModel, labels: CashBookCsvLabels) {
  const rows: unknown[][] = [[
    labels.income, labels.expenses, labels.date, labels.balance, labels.text,
    labels.receiptNumber, labels.receiptReference, labels.correctionReference,
    labels.correctionReason, labels.postingReference, labels.receiptDate,
    labels.externalReceiptNumber, labels.receiptDescription, labels.replacesReceipt,
    labels.receiptChangeReason, labels.attachments,
  ]]
  rows.unshift(
    [labels.company, sanitizeCashBookCsvText(model.workspaceName)],
    [labels.register, sanitizeCashBookCsvText(model.registerName)],
    [labels.currency, model.currency],
    [labels.periodStart, model.periodStart],
    [labels.periodEnd, model.periodEnd],
    [labels.openingBalance, decimalAmount(model.openingBalanceMinor, model.currency)],
    [labels.totalIncome, decimalAmount(model.incomeTotalMinor, model.currency)],
    [labels.totalExpenses, decimalAmount(model.expenseTotalMinor, model.currency)],
    [labels.totalTransferIn, decimalAmount(model.transferInTotalMinor, model.currency)],
    [labels.totalTransferOut, decimalAmount(model.transferOutTotalMinor, model.currency)],
    [labels.closingBalance, decimalAmount(model.closingBalanceMinor, model.currency)],
    [],
  )
  for (const row of model.rows) {
    rows.push([
      row.incomeMinor === null ? '' : decimalAmount(row.incomeMinor, model.currency),
      row.expenseMinor === null ? '' : decimalAmount(row.expenseMinor, model.currency),
      row.date,
      decimalAmount(row.balanceMinor, model.currency),
      sanitizeCashBookCsvText(row.text),
      sanitizeCashBookCsvText(row.receiptNumber ?? ''),
      sanitizeCashBookCsvText(row.receiptReference ?? ''),
      sanitizeCashBookCsvText(row.correctionReference ?? ''),
      sanitizeCashBookCsvText(row.correctionReason ?? ''),
      sanitizeCashBookCsvText(row.id),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.receiptDate ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.externalReceiptNumber ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.description ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.supersedesReceiptId ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptDocuments.map((receipt) => receipt.changeReason ?? '').filter(Boolean).join('; ')),
      sanitizeCashBookCsvText(row.receiptAttachments.join('; ')),
    ])
  }
  return `\ufeff${rows.map((row) => row.map((value) => csvCell(value)).join(',')).join('\r\n')}`
}
