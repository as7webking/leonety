export const cashBookDefaultPeriods = ['current_month', 'previous_month', 'current_year', 'all_dates'] as const
export type CashBookDefaultPeriod = typeof cashBookDefaultPeriods[number]
export type CashBookCsvFormat = 'standard' | 'german'
export type CashBookReconciliationInput = 'manual' | 'denominations'
export type CashBookPrintDensity = 'standard' | 'compact'

export type CashBookSettings = {
  defaultRegisterId: string | null
  defaultReportingPeriod: CashBookDefaultPeriod
  receiptNumberPrefix: string
  receiptNumberWidth: number
  printDensity: CashBookPrintDensity
  csvFormat: CashBookCsvFormat
  reconciliationInput: CashBookReconciliationInput
  fiscalYearStartMonth: number
  persisted: boolean
}

export const defaultCashBookSettings: CashBookSettings = {
  defaultRegisterId: null,
  defaultReportingPeriod: 'current_month',
  receiptNumberPrefix: 'KB',
  receiptNumberWidth: 6,
  printDensity: 'standard',
  csvFormat: 'standard',
  reconciliationInput: 'manual',
  fiscalYearStartMonth: 1,
  persisted: false,
}

function dateOnly(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function getCashBookFiscalYearStart(today: string, startMonth: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || !Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error('cash_book_settings_invalid_fiscal_year')
  }
  const [year, month] = today.split('-').map(Number)
  return dateOnly(month >= startMonth ? year : year - 1, startMonth, 1)
}

export function getCashBookDefaultPeriodRange(
  period: CashBookDefaultPeriod,
  today: string,
  openingDate: string | null,
  fiscalYearStartMonth = 1,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('cash_book_settings_invalid_date')
  const [year, month] = today.split('-').map(Number)
  const previous = new Date(Date.UTC(year, month - 2, 1))
  const start = period === 'current_month' ? dateOnly(year, month, 1)
    : period === 'previous_month' ? dateOnly(previous.getUTCFullYear(), previous.getUTCMonth() + 1, 1)
      : period === 'current_year' ? getCashBookFiscalYearStart(today, fiscalYearStartMonth)
        : openingDate ?? today
  const end = period === 'previous_month'
    ? dateOnly(previous.getUTCFullYear(), previous.getUTCMonth() + 1, new Date(Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth() + 1, 0)).getUTCDate())
    : today
  return { start, end }
}

export function formatCashBookReceiptNumberExample(prefix: string, year: number, width: number) {
  const safePrefix = prefix.trim()
  if (!/^[A-Za-z0-9._-]{1,24}$/.test(safePrefix) || !Number.isInteger(width) || width < 1 || width > 12) {
    throw new Error('cash_book_settings_invalid_receipt_format')
  }
  return `${safePrefix}-${year}-${String(1).padStart(width, '0')}`
}

export function cashBookSettingsFromRow(row: Record<string, unknown> | null): CashBookSettings {
  if (!row) return { ...defaultCashBookSettings }
  const prefix = typeof row.receipt_number_prefix === 'string'
    && /^[A-Za-z0-9._-]{1,24}$/.test(row.receipt_number_prefix)
    ? row.receipt_number_prefix : defaultCashBookSettings.receiptNumberPrefix
  const width = typeof row.receipt_number_width === 'number'
    && Number.isInteger(row.receipt_number_width) && row.receipt_number_width >= 1 && row.receipt_number_width <= 12
    ? row.receipt_number_width : defaultCashBookSettings.receiptNumberWidth
  const fiscalMonth = typeof row.fiscal_year_start_month === 'number'
    && Number.isInteger(row.fiscal_year_start_month) && row.fiscal_year_start_month >= 1 && row.fiscal_year_start_month <= 12
    ? row.fiscal_year_start_month : defaultCashBookSettings.fiscalYearStartMonth
  return {
    defaultRegisterId: typeof row.default_register_id === 'string' ? row.default_register_id : null,
    defaultReportingPeriod: cashBookDefaultPeriods.includes(row.default_reporting_period as CashBookDefaultPeriod)
      ? row.default_reporting_period as CashBookDefaultPeriod : defaultCashBookSettings.defaultReportingPeriod,
    receiptNumberPrefix: prefix,
    receiptNumberWidth: width,
    printDensity: row.print_density === 'compact' ? 'compact' : 'standard',
    csvFormat: row.csv_format === 'german' ? 'german' : 'standard',
    reconciliationInput: row.reconciliation_input === 'denominations' ? 'denominations' : 'manual',
    fiscalYearStartMonth: fiscalMonth,
    persisted: true,
  }
}
