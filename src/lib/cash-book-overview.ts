import type { CashBookBalance, CashBookEntry } from './cash-book'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { buildCashBookPeriodSnapshot } from './cash-book-controls.ts'

export interface CashBookOverviewPoint {
  date: string
  balanceMinor: string
}

export interface CashBookOverview {
  openingBalanceMinor: string
  closingBalanceMinor: string
  currentBalanceMinor: string
  inflowTotalMinor: string
  outflowTotalMinor: string
  transferInTotalMinor: string
  transferOutTotalMinor: string
  transactionCount: number
  balanceHistory: CashBookOverviewPoint[]
}

function downsample(points: CashBookOverviewPoint[], maxPoints: number) {
  if (!Number.isInteger(maxPoints) || maxPoints < 2) throw new Error('cash_book_chart_limit_invalid')
  if (points.length <= maxPoints) return points
  return Array.from({ length: maxPoints }, (_, index) => points[
    Math.floor(index * (points.length - 1) / (maxPoints - 1))
  ])
}

export function buildCashBookOverview(
  balance: CashBookBalance,
  entries: readonly CashBookEntry[],
  periodStart: string,
  periodEnd: string,
  maxChartPoints = 48,
): CashBookOverview {
  const first = balance.rows.find((row) => row.entry.kind === 'opening')
  if (!first) throw new Error('cash_book_opening_missing')
  const snapshot = buildCashBookPeriodSnapshot(balance, entries, first.entry.date, periodStart, periodEnd)
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  let inflow = BigInt(0)
  let outflow = BigInt(0)
  let transferIn = BigInt(0)
  let transferOut = BigInt(0)
  let transactionCount = 0
  const dailyBalances = new Map<string, string>()

  for (const row of balance.rows) {
    if (row.entry.date < periodStart || row.entry.date > periodEnd) continue
    dailyBalances.set(row.entry.date, String(row.balanceMinor))
    if (row.entry.kind === 'opening') continue
    transactionCount += 1
    const original = row.entry.kind === 'reversal'
      ? byId.get(row.entry.reversesEntryId ?? '')
      : undefined
    const isTransfer = Boolean(row.entry.transferId || original?.transferId)
    const signed = BigInt(row.signedAmountMinor)
    if (isTransfer) {
      if (signed > BigInt(0)) transferIn += signed
      else transferOut -= signed
    } else if (signed > BigInt(0)) inflow += signed
    else outflow -= signed
  }

  const opening = BigInt(snapshot.openingBalanceMinor)
  const closing = BigInt(snapshot.closingBalanceMinor)
  if (opening + inflow - outflow + transferIn - transferOut !== closing) {
    throw new Error('cash_book_overview_totals_inconsistent')
  }

  const history = [
    { date: periodStart, balanceMinor: snapshot.openingBalanceMinor },
    ...[...dailyBalances].map(([date, balanceMinor]) => ({ date, balanceMinor })),
    { date: periodEnd, balanceMinor: snapshot.closingBalanceMinor },
  ]

  return {
    openingBalanceMinor: snapshot.openingBalanceMinor,
    closingBalanceMinor: snapshot.closingBalanceMinor,
    currentBalanceMinor: String(balance.closingBalanceMinor),
    inflowTotalMinor: inflow.toString(),
    outflowTotalMinor: outflow.toString(),
    transferInTotalMinor: transferIn.toString(),
    transferOutTotalMinor: transferOut.toString(),
    transactionCount,
    balanceHistory: downsample(history, maxChartPoints),
  }
}
