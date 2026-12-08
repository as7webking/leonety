import type { CashBookBalance } from './cash-book'
import type { CashBookAnnualSummary } from './cash-book-controls'

export interface CashBookPrintRow {
  id: string
  date: string
  createdAt: string
  kind: string
  currency: string
  registerId: string
  transferId: string | null
  incomeMinor: number | null
  expenseMinor: number | null
  balanceMinor: number
  text: string
  receiptNumber: string | null
  receiptReference: string | null
  correctionReference: string | null
  correctionReason: string | null
  receiptAttachments: string[]
  receiptDocuments: CashBookPrintReceipt[]
}

export interface CashBookPrintReceipt {
  filename: string
  receiptDate: string | null
  externalReceiptNumber: string | null
  description: string | null
  supersedesReceiptId: string | null
  changeReason: string | null
}

export interface CashBookPrintModel {
  workspaceName: string
  registerName: string
  currency: string
  periodStart: string
  periodEnd: string
  openingBalanceMinor: number
  incomeTotalMinor: string
  expenseTotalMinor: string
  transferInTotalMinor: string
  transferOutTotalMinor: string
  closingBalanceMinor: number
  rows: CashBookPrintRow[]
}

export interface PeriodClosurePrintModel {
  workspaceName: string
  registerName: string
  currency: string
  periodStart: string
  periodEnd: string
  openingBalanceMinor: string
  incomeTotalMinor: string
  expenseTotalMinor: string
  transferInTotalMinor: string
  transferOutTotalMinor: string
  closingBalanceMinor: string
  reconciliationStatus: 'not_reconciled' | 'matched' | 'discrepancy'
  closedAt: string
  closedBy: string
}

export interface CashBookAnnualSummaryPrintModel extends CashBookAnnualSummary {
  workspaceName: string
  registerName: string
  currency: string
  generatedAt: string
  reconciliationReferences: string[]
}

export function buildCashBookPrintModel(params: {
  balance: CashBookBalance
  workspaceName: string
  registerName: string
  currency: string
  periodStart: string
  periodEnd: string
  receiptAttachmentsByEntry?: Readonly<Record<string, readonly string[]>>
  receiptDocumentsByEntry?: Readonly<Record<string, readonly CashBookPrintReceipt[]>>
}): CashBookPrintModel {
  const { balance, periodStart, periodEnd } = params
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const parsed = new Date(`${value}T00:00:00.000Z`)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }
  if (!validDate(periodStart) || !validDate(periodEnd) || periodStart > periodEnd) {
    throw new Error('A valid inclusive cash-book date range is required.')
  }
  if (balance.rows.some((row) => row.entry.currency.toUpperCase() !== params.currency.toUpperCase())) {
    throw new Error('Cash-book print currency must match every register entry.')
  }

  let openingBalanceMinor = 0
  let closingBalanceMinor = 0
  let incomeTotalMinor = BigInt(0)
  let expenseTotalMinor = BigInt(0)
  let transferInTotalMinor = BigInt(0)
  let transferOutTotalMinor = BigInt(0)
  const rows: CashBookPrintRow[] = []

  for (const row of balance.rows) {
    if (row.entry.date < periodStart) openingBalanceMinor = row.balanceMinor
    if (row.entry.date <= periodEnd) closingBalanceMinor = row.balanceMinor
    if (row.entry.date < periodStart || row.entry.date > periodEnd) continue

    const isOpening = row.entry.kind === 'opening'
    const incomeMinor = !isOpening && row.signedAmountMinor > 0 ? row.signedAmountMinor : null
    const expenseMinor = !isOpening && row.signedAmountMinor < 0 ? Math.abs(row.signedAmountMinor) : null
    const receipt = row.entry.receiptReference?.trim() || null
    if (row.entry.transferId) {
      if (incomeMinor !== null) transferInTotalMinor += BigInt(incomeMinor)
      if (expenseMinor !== null) transferOutTotalMinor += BigInt(expenseMinor)
    } else {
      if (incomeMinor !== null) incomeTotalMinor += BigInt(incomeMinor)
      if (expenseMinor !== null) expenseTotalMinor += BigInt(expenseMinor)
    }

    rows.push({
      id: row.entry.id,
      date: row.entry.date,
      createdAt: row.entry.createdAt,
      kind: row.entry.kind,
      currency: row.entry.currency,
      registerId: row.entry.registerId,
      transferId: row.entry.transferId ?? null,
      incomeMinor,
      expenseMinor,
      balanceMinor: row.balanceMinor,
      text: row.entry.description.trim(),
      receiptNumber: row.entry.receiptNumber?.trim() || null,
      receiptReference: receipt,
      correctionReference: row.entry.reversesEntryId ?? null,
      correctionReason: row.entry.correctionReason?.trim() || null,
      receiptAttachments: [...(params.receiptAttachmentsByEntry?.[row.entry.id] ?? [])],
      receiptDocuments: [...(params.receiptDocumentsByEntry?.[row.entry.id] ?? [])],
    })
  }

  return {
    workspaceName: params.workspaceName,
    registerName: params.registerName,
    currency: params.currency.toUpperCase(),
    periodStart,
    periodEnd,
    openingBalanceMinor,
    incomeTotalMinor: incomeTotalMinor.toString(),
    expenseTotalMinor: expenseTotalMinor.toString(),
    transferInTotalMinor: transferInTotalMinor.toString(),
    transferOutTotalMinor: transferOutTotalMinor.toString(),
    closingBalanceMinor,
    rows,
  }
}
