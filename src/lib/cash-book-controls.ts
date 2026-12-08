import type { CashBookBalance, CashBookEntry } from './cash-book'

export interface CashBookPeriodSnapshot {
  openingBalanceMinor: string
  incomeTotalMinor: string
  expenseTotalMinor: string
  transferInTotalMinor: string
  transferOutTotalMinor: string
  closingBalanceMinor: string
}

export type CashBookDatePreset = 'today' | 'current_month' | 'previous_month'

export interface CashBookAnnualSummary extends CashBookPeriodSnapshot {
  periodStart: string
  periodEnd: string
}

export function getCashBookMonthRange(monthValue: string) {
  if (!/^\d{4}-\d{2}$/.test(monthValue)) throw new Error('cash_book_period_invalid')
  const [year, month] = monthValue.split('-').map(Number)
  const firstDay = new Date(Date.UTC(year, month - 1, 1))
  if (month < 1 || month > 12 || firstDay.toISOString().slice(0, 7) !== monthValue) {
    throw new Error('cash_book_period_invalid')
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { start: monthValue + '-01', end: monthValue + '-' + String(lastDay).padStart(2, '0') }
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function getCashBookAnnualRange(periodStart: string, asOfDate: string) {
  if (!isCalendarDate(periodStart) || !isCalendarDate(asOfDate) || periodStart > asOfDate) {
    throw new Error('cash_book_period_invalid')
  }
  const [year, month, day] = periodStart.split('-').map(Number)
  const anniversary = new Date(Date.UTC(year, month - 1, day))
  anniversary.setUTCFullYear(year + 1)
  anniversary.setUTCDate(anniversary.getUTCDate() - 1)
  const annualEnd = anniversary.toISOString().slice(0, 10)
  return { start: periodStart, end: annualEnd < asOfDate ? annualEnd : asOfDate }
}

export function getCashBookDatePresetRange(preset: CashBookDatePreset, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('cash_book_period_invalid')
  const [year, month, day] = today.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.toISOString().slice(0, 10) !== today) throw new Error('cash_book_period_invalid')

  if (preset === 'today') return { start: today, end: today }
  if (preset === 'current_month') return { start: `${today.slice(0, 7)}-01`, end: today }

  const previousMonth = new Date(Date.UTC(year, month - 2, 1))
  const previousYear = previousMonth.getUTCFullYear()
  const previousMonthNumber = previousMonth.getUTCMonth() + 1
  const monthStart = `${previousYear}-${String(previousMonthNumber).padStart(2, '0')}-01`
  const monthEnd = new Date(Date.UTC(previousYear, previousMonthNumber, 0)).getUTCDate()
  return {
    start: monthStart,
    end: `${monthStart.slice(0, 7)}-${String(monthEnd).padStart(2, '0')}`,
  }
}

export function calculateCashCountDifference(expectedBalanceMinor: number | string, countedBalanceMinor: number | string) {
  const expected = BigInt(expectedBalanceMinor)
  const counted = BigInt(countedBalanceMinor)
  if (expected < BigInt(0) || counted < BigInt(0)
    || expected > BigInt(Number.MAX_SAFE_INTEGER)
    || counted > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('cash_count_amount_out_of_range')
  }
  return (counted - expected).toString()
}

export function buildCashBookPeriodSnapshot(
  balance: CashBookBalance,
  entries: readonly CashBookEntry[],
  openingDate: string,
  periodStart: string,
  periodEnd: string,
): CashBookPeriodSnapshot {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate)
    || !/^\d{4}-\d{2}-\d{2}$/.test(periodStart)
    || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)
    || periodStart > periodEnd || periodEnd < openingDate) {
    throw new Error('cash_book_period_invalid')
  }

  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const registerOpening = balance.rows.find((row) => row.entry.kind === 'opening')
  if (!registerOpening) throw new Error('cash_book_opening_missing')

  const periodOpening = periodStart <= openingDate && openingDate <= periodEnd
    ? BigInt(registerOpening.entry.amountMinor)
    : BigInt(balance.rows.filter((row) => row.entry.date < periodStart).at(-1)?.balanceMinor ?? 0)
  const effectiveStart = periodStart < openingDate ? openingDate : periodStart
  let income = BigInt(0)
  let expenses = BigInt(0)
  let transferIn = BigInt(0)
  let transferOut = BigInt(0)
  let closing = BigInt(0)

  for (const row of balance.rows) {
    if (row.entry.date <= periodEnd) closing = BigInt(row.balanceMinor)
    if (row.entry.date < effectiveStart || row.entry.date > periodEnd) continue
    if (row.entry.transferId) {
      if (row.entry.kind === 'income') transferIn += BigInt(row.entry.amountMinor)
      if (row.entry.kind === 'expense') transferOut += BigInt(row.entry.amountMinor)
    } else if (row.entry.kind === 'income') income += BigInt(row.entry.amountMinor)
    else if (row.entry.kind === 'expense') expenses += BigInt(row.entry.amountMinor)
    else if (row.entry.kind === 'reversal') {
      const original = byId.get(row.entry.reversesEntryId ?? '')
      if (!original?.transferId && original?.kind === 'income') income -= BigInt(row.entry.amountMinor)
      if (!original?.transferId && original?.kind === 'expense') expenses -= BigInt(row.entry.amountMinor)
      if (original?.transferId && original.kind === 'income') transferIn -= BigInt(row.entry.amountMinor)
      if (original?.transferId && original.kind === 'expense') transferOut -= BigInt(row.entry.amountMinor)
    }
  }

  if (periodOpening + income - expenses + transferIn - transferOut !== closing) {
    throw new Error('cash_book_period_totals_inconsistent')
  }
  return {
    openingBalanceMinor: periodOpening.toString(),
    incomeTotalMinor: income.toString(),
    expenseTotalMinor: expenses.toString(),
    transferInTotalMinor: transferIn.toString(),
    transferOutTotalMinor: transferOut.toString(),
    closingBalanceMinor: closing.toString(),
  }
}

export function buildCashBookAnnualSummary(
  balance: CashBookBalance,
  entries: readonly CashBookEntry[],
  openingDate: string,
  periodStart: string,
  asOfDate: string,
): CashBookAnnualSummary {
  const range = getCashBookAnnualRange(periodStart, asOfDate)
  if (balance.negativeBalanceEntryIds.length > 0) throw new Error('cash_book_negative_balance')
  return {
    ...buildCashBookPeriodSnapshot(balance, entries, openingDate, range.start, range.end),
    periodStart: range.start,
    periodEnd: range.end,
  }
}
