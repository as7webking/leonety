export type ElectronicInvoiceProfile = 'en16931' | 'xrechnung' | 'zugferd-en16931'
export type DecimalString = string

export interface ElectronicInvoiceEndpoint {
  schemeId: string
  value: string
}

export interface ElectronicInvoiceAddress {
  street: string
  additionalStreet?: string | null
  city: string
  postalCode: string
  subdivision?: string | null
  countryCode: string
}

export interface ElectronicInvoiceParty {
  legalName: string
  tradingName?: string | null
  identifier?: string | null
  legalRegistrationIdentifier?: string | null
  vatIdentifier?: string | null
  taxRegistrationIdentifier?: string | null
  endpoint?: ElectronicInvoiceEndpoint | null
  address: ElectronicInvoiceAddress
  contactName?: string | null
  telephone?: string | null
  email?: string | null
}

export interface ElectronicInvoiceAllowanceCharge {
  amount: DecimalString
  reason: string
  reasonCode?: string | null
  vatCategoryCode: string
  vatRate: DecimalString
}

export interface ElectronicInvoiceLine {
  id: string
  description: string
  quantity: DecimalString
  unitCode: string
  unitPrice: DecimalString
  netAmount: DecimalString
  vatCategoryCode: string
  vatRate: DecimalString
  exemptionReason?: string | null
  exemptionReasonCode?: string | null
  allowances: ElectronicInvoiceAllowanceCharge[]
  charges: ElectronicInvoiceAllowanceCharge[]
}

export interface ElectronicInvoiceVatBreakdown {
  vatCategoryCode: string
  vatRate: DecimalString
  taxableAmount: DecimalString
  taxAmount: DecimalString
  exemptionReason?: string | null
  exemptionReasonCode?: string | null
}

export interface CanonicalElectronicInvoice {
  schemaVersion: 1
  profile: ElectronicInvoiceProfile
  recipientContext: 'b2b' | 'b2g' | 'other'
  b2gRequirementSet?: 'federal-erechv' | 'recipient-specific' | null
  specificationId: string
  businessProcessType?: string | null
  invoiceNumber: string
  invoiceTypeCode: string
  issueDate: string
  supplyDate?: string | null
  servicePeriod?: { start: string; end: string } | null
  currency: string
  seller: ElectronicInvoiceParty
  buyer: ElectronicInvoiceParty
  buyerReference?: string | null
  purchaseOrderReference?: string | null
  projectReference?: string | null
  contractReference?: string | null
  precedingInvoice?: { invoiceId: string; invoiceNumber: string; issueDate?: string | null } | null
  payment: {
    meansCode?: string | null
    dueDate?: string | null
    terms?: string | null
    accountIdentifier?: string | null
    accountName?: string | null
    paymentReference?: string | null
  }
  lines: ElectronicInvoiceLine[]
  allowances: ElectronicInvoiceAllowanceCharge[]
  charges: ElectronicInvoiceAllowanceCharge[]
  vatBreakdown: ElectronicInvoiceVatBreakdown[]
  totals: {
    lineNetTotal: DecimalString
    allowanceTotal: DecimalString
    chargeTotal: DecimalString
    taxExclusive: DecimalString
    vatTotal: DecimalString
    taxInclusive: DecimalString
    prepaidAmount: DecimalString
    roundingAmount: DecimalString
    payableAmount: DecimalString
  }
}

export interface ExistingInvoiceTotals {
  subtotal: string | number
  taxAmount: string | number
  total: string | number
}

export interface ElectronicInvoiceIssue {
  field: string
  code: 'required' | 'invalid_decimal' | 'invalid_date' | 'unbalanced_totals' | 'snapshot_mismatch'
}

function decimalParts(value: string): { coefficient: bigint; scale: number } | null {
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value)
  if (!match) return null
  const fraction = match[3] ?? ''
  const digits = `${match[2]}${fraction}`
  const coefficient = BigInt(digits) * (match[1] === '-' ? BigInt(-1) : BigInt(1))
  return { coefficient, scale: fraction.length }
}

function decimalSum(values: string[]): string | null {
  const parts = values.map(decimalParts)
  if (parts.some((part) => part === null)) return null
  const scale = Math.max(0, ...parts.map((part) => part?.scale ?? 0))
  const coefficient = parts.reduce((sum, part) => sum + (part?.coefficient ?? BigInt(0)) * BigInt(10) ** BigInt(scale - (part?.scale ?? 0)), BigInt(0))
  const negative = coefficient < BigInt(0)
  const absolute = (negative ? -coefficient : coefficient).toString().padStart(scale + 1, '0')
  if (scale === 0) return `${negative ? '-' : ''}${absolute}`
  const whole = absolute.slice(0, -scale)
  const fraction = absolute.slice(-scale).replace(/0+$/, '')
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

function decimalEqual(left: string, right: string): boolean {
  const sum = decimalSum([left, `-${right}`])
  return sum === '0'
}

function validDate(value: string | null | undefined): boolean {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function sumForKey(rows: Array<{ key: string; amount: string }>): Map<string, string> | null {
  const grouped = new Map<string, string[]>()
  for (const row of rows) grouped.set(row.key, [...(grouped.get(row.key) ?? []), row.amount])
  const result = new Map<string, string>()
  for (const [key, amounts] of grouped) {
    const total = decimalSum(amounts)
    if (total === null) return null
    result.set(key, total)
  }
  return result
}

function required(issues: ElectronicInvoiceIssue[], field: string, value: string | null | undefined) {
  if (!value?.trim()) issues.push({ field, code: 'required' })
}

export function validateCanonicalElectronicInvoice(
  invoice: CanonicalElectronicInvoice,
  existing: ExistingInvoiceTotals,
): ElectronicInvoiceIssue[] {
  const issues: ElectronicInvoiceIssue[] = []
  for (const [field, value] of [
    ['invoiceNumber', invoice.invoiceNumber], ['invoiceTypeCode', invoice.invoiceTypeCode],
    ['specificationId', invoice.specificationId], ['currency', invoice.currency],
    ['seller.legalName', invoice.seller.legalName], ['buyer.legalName', invoice.buyer.legalName],
    ['seller.address.street', invoice.seller.address.street], ['seller.address.city', invoice.seller.address.city],
    ['seller.address.postalCode', invoice.seller.address.postalCode], ['seller.address.countryCode', invoice.seller.address.countryCode],
    ['buyer.address.street', invoice.buyer.address.street], ['buyer.address.city', invoice.buyer.address.city],
    ['buyer.address.postalCode', invoice.buyer.address.postalCode], ['buyer.address.countryCode', invoice.buyer.address.countryCode],
  ] as Array<[string, string | null | undefined]>) required(issues, field, value)

  if (!validDate(invoice.issueDate)) issues.push({ field: 'issueDate', code: 'invalid_date' })
  if (!/^[A-Z]{3}$/.test(invoice.currency)) issues.push({ field: 'currency', code: 'required' })
  if (!invoice.supplyDate && !invoice.servicePeriod) issues.push({ field: 'supplyDateOrServicePeriod', code: 'required' })
  if (invoice.supplyDate && !validDate(invoice.supplyDate)) issues.push({ field: 'supplyDate', code: 'invalid_date' })
  if (invoice.servicePeriod && (!validDate(invoice.servicePeriod.start) || !validDate(invoice.servicePeriod.end) || invoice.servicePeriod.start > invoice.servicePeriod.end)) {
    issues.push({ field: 'servicePeriod', code: 'invalid_date' })
  }

  if (!invoice.lines.length) issues.push({ field: 'lines', code: 'required' })
  invoice.lines.forEach((line, index) => {
    for (const [name, value] of [['id', line.id], ['description', line.description], ['unitCode', line.unitCode], ['vatCategoryCode', line.vatCategoryCode]] as Array<[string, string]>) {
      required(issues, `lines.${index}.${name}`, value)
    }
    for (const [name, value] of [['quantity', line.quantity], ['unitPrice', line.unitPrice], ['netAmount', line.netAmount], ['vatRate', line.vatRate]] as Array<[string, string]>) {
      if (!decimalParts(value)) issues.push({ field: `lines.${index}.${name}`, code: 'invalid_decimal' })
    }
    for (const [kind, entries] of [['allowances', line.allowances], ['charges', line.charges]] as const) {
      entries.forEach((entry, entryIndex) => {
        if (!decimalParts(entry.amount) || !decimalParts(entry.vatRate)) issues.push({ field: `lines.${index}.${kind}.${entryIndex}`, code: 'invalid_decimal' })
        required(issues, `lines.${index}.${kind}.${entryIndex}.reason`, entry.reason)
        required(issues, `lines.${index}.${kind}.${entryIndex}.vatCategoryCode`, entry.vatCategoryCode)
      })
    }
  })

  for (const [kind, entries] of [['allowances', invoice.allowances], ['charges', invoice.charges]] as const) {
    entries.forEach((entry, index) => {
      if (!decimalParts(entry.amount) || !decimalParts(entry.vatRate)) issues.push({ field: `${kind}.${index}`, code: 'invalid_decimal' })
      required(issues, `${kind}.${index}.reason`, entry.reason)
      required(issues, `${kind}.${index}.vatCategoryCode`, entry.vatCategoryCode)
    })
  }

  const amountFields = Object.entries(invoice.totals)
  for (const [field, value] of amountFields) {
    if (!decimalParts(value)) issues.push({ field: `totals.${field}`, code: 'invalid_decimal' })
  }
  invoice.vatBreakdown.forEach((row, index) => {
    for (const field of ['taxableAmount', 'taxAmount', 'vatRate'] as const) {
      if (!decimalParts(row[field])) issues.push({ field: `vatBreakdown.${index}.${field}`, code: 'invalid_decimal' })
    }
    required(issues, `vatBreakdown.${index}.vatCategoryCode`, row.vatCategoryCode)
    const category = row.vatCategoryCode.toUpperCase()
    const requiresReason = ['E', 'AE', 'K', 'G', 'O'].includes(category)
      || (decimalParts(row.vatRate)?.coefficient === BigInt(0) && category !== 'Z')
    if (requiresReason) required(issues, `vatBreakdown.${index}.exemptionReason`, row.exemptionReason || row.exemptionReasonCode)
  })

  if (invoice.profile === 'xrechnung' || invoice.profile === 'en16931' || invoice.profile === 'zugferd-en16931') {
    required(issues, 'seller.endpoint.schemeId', invoice.seller.endpoint?.schemeId)
    required(issues, 'seller.endpoint.value', invoice.seller.endpoint?.value)
    required(issues, 'buyer.endpoint.schemeId', invoice.buyer.endpoint?.schemeId)
    required(issues, 'buyer.endpoint.value', invoice.buyer.endpoint?.value)
  }
  if (invoice.profile === 'xrechnung') required(issues, 'buyerReference', invoice.buyerReference)
  if (invoice.profile === 'xrechnung') {
    required(issues, 'seller.contactName', invoice.seller.contactName)
    required(issues, 'seller.telephone', invoice.seller.telephone)
  }
  if (invoice.recipientContext === 'b2g') required(issues, 'buyerReference', invoice.buyerReference)
  if (['381', '384'].includes(invoice.invoiceTypeCode)) required(issues, 'precedingInvoice.invoiceNumber', invoice.precedingInvoice?.invoiceNumber)
  if (invoice.recipientContext === 'b2g' && invoice.b2gRequirementSet === 'federal-erechv') {
    required(issues, 'seller.email', invoice.seller.email)
    required(issues, 'payment.accountIdentifier', invoice.payment.accountIdentifier)
    if (!invoice.payment.dueDate && !invoice.payment.terms) issues.push({ field: 'payment.dueDateOrTerms', code: 'required' })
  }

  if (issues.some((issue) => issue.code === 'invalid_decimal')) return issues
  const lineNet = decimalSum(invoice.lines.map((line) => line.netAmount))
  const taxExclusive = decimalSum([
    invoice.totals.lineNetTotal,
    `-${invoice.totals.allowanceTotal}`,
    invoice.totals.chargeTotal,
  ])
  const breakdownTaxable = decimalSum(invoice.vatBreakdown.map((row) => row.taxableAmount))
  const breakdownTax = decimalSum(invoice.vatBreakdown.map((row) => row.taxAmount))
  const taxInclusive = decimalSum([invoice.totals.taxExclusive, invoice.totals.vatTotal])
  const payable = decimalSum([
    invoice.totals.taxInclusive,
    `-${invoice.totals.prepaidAmount}`,
    invoice.totals.roundingAmount,
  ])
  if (
    lineNet === null || taxExclusive === null || breakdownTaxable === null || breakdownTax === null || taxInclusive === null || payable === null
    || !decimalEqual(lineNet, invoice.totals.lineNetTotal)
    || !decimalEqual(taxExclusive, invoice.totals.taxExclusive)
    || !decimalEqual(breakdownTaxable, invoice.totals.taxExclusive)
    || !decimalEqual(breakdownTax, invoice.totals.vatTotal)
    || !decimalEqual(taxInclusive, invoice.totals.taxInclusive)
    || !decimalEqual(payable, invoice.totals.payableAmount)
  ) issues.push({ field: 'totals', code: 'unbalanced_totals' })

  const expectedTaxableByCategory = sumForKey([
    ...invoice.lines.map((line) => ({ key: `${line.vatCategoryCode}|${line.vatRate}`, amount: line.netAmount })),
    ...invoice.charges.map((entry) => ({ key: `${entry.vatCategoryCode}|${entry.vatRate}`, amount: entry.amount })),
    ...invoice.allowances.map((entry) => ({ key: `${entry.vatCategoryCode}|${entry.vatRate}`, amount: `-${entry.amount}` })),
  ])
  const actualTaxableByCategory = sumForKey(invoice.vatBreakdown.map((row) => ({
    key: `${row.vatCategoryCode}|${row.vatRate}`,
    amount: row.taxableAmount,
  })))
  const expectedHeaderAllowances = decimalSum(invoice.allowances.map((entry) => entry.amount)) ?? '0'
  const expectedHeaderCharges = decimalSum(invoice.charges.map((entry) => entry.amount)) ?? '0'
  if (
    expectedTaxableByCategory === null || actualTaxableByCategory === null
    || expectedTaxableByCategory.size !== actualTaxableByCategory.size
    || [...expectedTaxableByCategory].some(([key, amount]) => !decimalEqual(amount, actualTaxableByCategory.get(key) ?? 'NaN'))
    || !decimalEqual(expectedHeaderAllowances, invoice.totals.allowanceTotal)
    || !decimalEqual(expectedHeaderCharges, invoice.totals.chargeTotal)
  ) issues.push({ field: 'vatBreakdown', code: 'unbalanced_totals' })

  if (
    !decimalEqual(String(existing.subtotal), invoice.totals.lineNetTotal)
    || !decimalEqual(String(existing.taxAmount), invoice.totals.vatTotal)
    || !decimalEqual(String(existing.total), invoice.totals.taxInclusive)
  ) issues.push({ field: 'existingInvoiceTotals', code: 'snapshot_mismatch' })

  return issues
}
