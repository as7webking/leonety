export function cashBookCurrencyDigits(currency: string) {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
}

export function parseCashBookAmount(value: string, currency: string): number {
  const digits = cashBookCurrencyDigits(currency)
  const normalized = value.trim().replace(',', '.')
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized)
  if (!match || (match[2]?.length ?? 0) > digits) throw new Error('invalid_amount')
  const scale = BigInt(10) ** BigInt(digits)
  const whole = BigInt(match[1])
  const fraction = BigInt((match[2] ?? '').padEnd(digits, '0') || '0')
  const minor = whole * scale + fraction
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('amount_too_large')
  return Number(minor)
}

export function cashBookMinorToInput(amountMinor: number | string, currency: string) {
  const digits = cashBookCurrencyDigits(currency)
  const minor = BigInt(amountMinor)
  const scale = BigInt(10) ** BigInt(digits)
  const whole = minor / scale
  if (!digits) return whole.toString()
  return `${whole.toString()}.${(minor % scale).toString().padStart(digits, '0')}`
}

export function formatCashBookAmount(amountMinor: number | string, currency: string, locale: string) {
  const digits = cashBookCurrencyDigits(currency)
  const minor = BigInt(amountMinor)
  const absolute = minor < BigInt(0) ? -minor : minor
  const scale = BigInt(10) ** BigInt(digits)
  const major = absolute / scale
  const fraction = absolute % scale
  const integerText = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(major)
  const fractionText = digits
    ? new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: digits, maximumFractionDigits: 0 }).format(fraction)
    : ''
  const decimal = digits ? new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.' : ''
  const numberText = `${integerText}${digits ? `${decimal}${fractionText}` : ''}`
  const parts = new Intl.NumberFormat(locale, {
    style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).formatToParts(minor < BigInt(0) ? -1 : 1)
  const numericTypes = new Set(['integer', 'group', 'decimal', 'fraction'])
  const first = parts.findIndex((part) => numericTypes.has(part.type))
  const last = parts.findLastIndex((part) => numericTypes.has(part.type))
  return `${parts.slice(0, first).map((part) => part.value).join('')}${numberText}${parts.slice(last + 1).map((part) => part.value).join('')}`
}
