export interface CashDenomination {
  minor: string
  kind: 'banknote' | 'coin'
}

export interface CashDenominationLine {
  denominationMinor: string
  quantity: string
  subtotalMinor: string
}

export interface CashDenominationSnapshot {
  currency: string
  denominations: CashDenominationLine[]
}

export interface CashDenominationCount {
  snapshot: CashDenominationSnapshot
  countedBalanceMinor: string
}

const MAX_MINOR = BigInt(Number.MAX_SAFE_INTEGER)

const denominationsByCurrency: Record<string, CashDenomination[]> = {
  EUR: [
    { minor: '50000', kind: 'banknote' },
    { minor: '20000', kind: 'banknote' },
    { minor: '10000', kind: 'banknote' },
    { minor: '5000', kind: 'banknote' },
    { minor: '2000', kind: 'banknote' },
    { minor: '1000', kind: 'banknote' },
    { minor: '500', kind: 'banknote' },
    { minor: '200', kind: 'coin' },
    { minor: '100', kind: 'coin' },
    { minor: '50', kind: 'coin' },
    { minor: '20', kind: 'coin' },
    { minor: '10', kind: 'coin' },
    { minor: '5', kind: 'coin' },
    { minor: '2', kind: 'coin' },
    { minor: '1', kind: 'coin' },
  ],
}

export function getCashDenominations(currency: string): CashDenomination[] | null {
  return denominationsByCurrency[currency.trim().toUpperCase()] ?? null
}

function parseQuantity(value: string) {
  if (!/^\d+$/.test(value)) throw new Error('invalid_quantity')
  const quantity = BigInt(value)
  if (quantity > MAX_MINOR) throw new Error('quantity_too_large')
  return quantity
}

export function countCashDenominations(currency: string, quantities: Record<string, string>): CashDenominationCount {
  const code = currency.trim().toUpperCase()
  const denominations = getCashDenominations(code)
  if (!denominations) throw new Error('unsupported_denomination_currency')

  const allowed = new Set(denominations.map((item) => item.minor))
  if (Object.keys(quantities).some((key) => !allowed.has(key))) throw new Error('unknown_denomination')

  let total = BigInt(0)
  const lines = denominations.map(({ minor }) => {
    const quantity = parseQuantity(quantities[minor] ?? '0')
    const subtotal = BigInt(minor) * quantity
    total += subtotal
    if (subtotal > MAX_MINOR || total > MAX_MINOR) throw new Error('count_too_large')
    return {
      denominationMinor: minor,
      quantity: quantity.toString(),
      subtotalMinor: subtotal.toString(),
    }
  })

  return { snapshot: { currency: code, denominations: lines }, countedBalanceMinor: total.toString() }
}

export function validateCashDenominationSnapshot(value: unknown, expectedCurrency: string): CashDenominationCount {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_denomination_snapshot')
  const input = value as { currency?: unknown; denominations?: unknown }
  if (Object.keys(input).some((key) => !['currency', 'denominations'].includes(key))) throw new Error('invalid_denomination_snapshot')
  if (typeof input.currency !== 'string' || input.currency.toUpperCase() !== expectedCurrency.trim().toUpperCase()) {
    throw new Error('denomination_currency_mismatch')
  }
  if (!Array.isArray(input.denominations)) throw new Error('invalid_denomination_snapshot')
  const quantities: Record<string, string> = {}
  for (const item of input.denominations) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('invalid_denomination_snapshot')
    const line = item as Record<string, unknown>
    if (Object.keys(line).some((key) => !['denominationMinor', 'quantity', 'subtotalMinor'].includes(key))) {
      throw new Error('invalid_denomination_snapshot')
    }
    if (typeof line.denominationMinor !== 'string' || typeof line.quantity !== 'string') {
      throw new Error('invalid_denomination_snapshot')
    }
    if (Object.hasOwn(quantities, line.denominationMinor)) throw new Error('duplicate_denomination')
    quantities[line.denominationMinor] = line.quantity
  }

  const result = countCashDenominations(expectedCurrency, quantities)
  if (result.snapshot.denominations.length !== input.denominations.length) throw new Error('incomplete_denomination_snapshot')
  for (let index = 0; index < result.snapshot.denominations.length; index += 1) {
    const actual = input.denominations[index] as Record<string, unknown>
    const expected = result.snapshot.denominations[index]
    if (actual.denominationMinor !== expected.denominationMinor
      || actual.quantity !== expected.quantity
      || actual.subtotalMinor !== expected.subtotalMinor) {
      throw new Error('invalid_denomination_subtotal')
    }
  }
  return result
}
