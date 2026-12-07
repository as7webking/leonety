export type CashBookEntryKind = 'opening' | 'income' | 'expense' | 'reversal'

export type CashBookMovementType =
  | 'opening_balance'
  | 'cash_income'
  | 'cash_expense'
  | 'owner_contribution'
  | 'owner_withdrawal'
  | 'cash_to_bank'
  | 'cash_from_bank'
  | 'cash_discrepancy_increase'
  | 'cash_discrepancy_decrease'
  | 'reversal'

export type CashBookReportingClass =
  | 'opening_balance'
  | 'cash_income_not_tax_classified'
  | 'cash_expense_not_tax_classified'
  | 'owner_equity_movement'
  | 'internal_cash_transfer'
  | 'cash_discrepancy'
  | 'reversal'

export interface CashBookMovementDefinition {
  direction: -1 | 0 | 1
  reportingClass: CashBookReportingClass
  receiptReference: 'optional' | 'required'
  entityRestriction: 'none' | 'professional_review_required'
  enabledForPosting: boolean
}

export const cashBookMovementDefinitions: Record<CashBookMovementType, CashBookMovementDefinition> = {
  opening_balance: { direction: 1, reportingClass: 'opening_balance', receiptReference: 'optional', entityRestriction: 'none', enabledForPosting: true },
  cash_income: { direction: 1, reportingClass: 'cash_income_not_tax_classified', receiptReference: 'optional', entityRestriction: 'none', enabledForPosting: true },
  cash_expense: { direction: -1, reportingClass: 'cash_expense_not_tax_classified', receiptReference: 'optional', entityRestriction: 'none', enabledForPosting: true },
  owner_contribution: { direction: 1, reportingClass: 'owner_equity_movement', receiptReference: 'required', entityRestriction: 'professional_review_required', enabledForPosting: false },
  owner_withdrawal: { direction: -1, reportingClass: 'owner_equity_movement', receiptReference: 'required', entityRestriction: 'professional_review_required', enabledForPosting: false },
  cash_to_bank: { direction: -1, reportingClass: 'internal_cash_transfer', receiptReference: 'required', entityRestriction: 'none', enabledForPosting: false },
  cash_from_bank: { direction: 1, reportingClass: 'internal_cash_transfer', receiptReference: 'required', entityRestriction: 'none', enabledForPosting: false },
  cash_discrepancy_increase: { direction: 1, reportingClass: 'cash_discrepancy', receiptReference: 'required', entityRestriction: 'none', enabledForPosting: false },
  cash_discrepancy_decrease: { direction: -1, reportingClass: 'cash_discrepancy', receiptReference: 'required', entityRestriction: 'none', enabledForPosting: false },
  reversal: { direction: 0, reportingClass: 'reversal', receiptReference: 'optional', entityRestriction: 'none', enabledForPosting: false },
}

export interface CashBookRegister {
  id: string
  workspaceId: string
  currency: string
  active: boolean
}

export interface CashBookEntry {
  id: string
  registerId: string
  workspaceId: string
  kind: CashBookEntryKind
  movementType?: CashBookMovementType | null
  date: string
  createdAt: string
  createdBy: string
  currency: string
  amountMinor: number
  description: string
  idempotencyKey: string
  sourceKey?: string | null
  transferId?: string | null
  receiptReference?: string | null
  receiptNumber?: string | null
  paymentMethod?: string | null
  openingConfirmed?: boolean
  reversesEntryId?: string | null
  correctionReason?: string | null
}

export interface CashBookRow {
  entry: CashBookEntry
  signedAmountMinor: number
  balanceMinor: number
}

export interface CashBookBalance {
  rows: CashBookRow[]
  closingBalanceMinor: number
  negativeBalanceEntryIds: string[]
}

export interface CashBookPeriodBalance {
  openingBalanceMinor: number
  closingBalanceMinor: number
}

export class CashBookDomainError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'CashBookDomainError'
    this.code = code
  }
}

function fail(code: string, message: string): never {
  throw new CashBookDomainError(code, message)
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function compareEntries(left: CashBookEntry, right: CashBookEntry) {
  return left.date.localeCompare(right.date)
    || Number(right.kind === 'opening') - Number(left.kind === 'opening')
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id)
}

function sameIdempotentRequest(left: CashBookEntry, right: CashBookEntry) {
  return left.registerId === right.registerId
    && left.workspaceId === right.workspaceId
    && left.kind === right.kind
    && (left.movementType ?? null) === (right.movementType ?? null)
    && left.date === right.date
    && left.createdBy === right.createdBy
    && left.currency.toUpperCase() === right.currency.toUpperCase()
    && left.amountMinor === right.amountMinor
    && left.description === right.description
    && (left.sourceKey ?? null) === (right.sourceKey ?? null)
    && (left.transferId ?? null) === (right.transferId ?? null)
    && (left.receiptReference ?? null) === (right.receiptReference ?? null)
    && (left.receiptNumber ?? null) === (right.receiptNumber ?? null)
    && (left.paymentMethod ?? null) === (right.paymentMethod ?? null)
    && (left.openingConfirmed ?? false) === (right.openingConfirmed ?? false)
    && (left.reversesEntryId ?? null) === (right.reversesEntryId ?? null)
    && (left.correctionReason ?? null) === (right.correctionReason ?? null)
}

function assertEntryBasics(register: CashBookRegister, entry: CashBookEntry) {
  if (entry.registerId !== register.id || entry.workspaceId !== register.workspaceId) {
    fail('workspace_mismatch', 'Entry does not belong to this register and workspace.')
  }
  if (entry.currency.toUpperCase() !== register.currency.toUpperCase()) {
    fail('currency_mismatch', 'Cash-book entries must use the register currency; conversion is not performed.')
  }
  if (!validDate(entry.date)) fail('invalid_date', 'Entry date must be a valid ISO calendar date.')
  if (!Number.isFinite(Date.parse(entry.createdAt)) || !entry.createdBy.trim()) {
    fail('missing_audit_metadata', 'Entry creation time and actor are required.')
  }
  if (!entry.id.trim() || !entry.idempotencyKey.trim()) {
    fail('missing_identity', 'Entry ID and idempotency key are required.')
  }
  if (!Number.isSafeInteger(entry.amountMinor) || entry.amountMinor < 0) {
    fail('invalid_amount', 'Amount must be a non-negative integer in minor currency units.')
  }
  if ((entry.receiptNumber?.length ?? 0) > 120 || (entry.receiptReference?.length ?? 0) > 500) {
    fail('invalid_receipt', 'Receipt number or reference exceeds the supported length.')
  }

  if (entry.movementType) {
    const definition = cashBookMovementDefinitions[entry.movementType]
    if (!definition) fail('invalid_movement_type', 'Cash-book movement type is not supported.')
    if (!definition.enabledForPosting) {
      fail(entry.movementType.startsWith('owner_') ? 'owner_movement_review_required' : 'movement_type_not_enabled',
        'This movement type is not enabled for posting until its accounting and database rules are approved.')
    }
    if (definition.receiptReference === 'required' && !entry.receiptReference?.trim()) {
      fail('receipt_reference_required', 'This movement type requires a receipt or bank reference.')
    }
    const expectedKind = entry.movementType === 'opening_balance'
      ? 'opening'
      : entry.movementType === 'reversal'
        ? 'reversal'
        : definition.direction > 0 ? 'income' : 'expense'
    if (entry.kind !== expectedKind) fail('movement_direction_mismatch', 'Movement direction does not match the entry kind.')
  }

  if (entry.kind === 'opening') {
    if (entry.openingConfirmed !== true) {
      fail('opening_not_confirmed', 'Opening balance requires explicit confirmation.')
    }
  } else if (entry.kind === 'income' || entry.kind === 'expense') {
    if (entry.amountMinor === 0) fail('invalid_amount', 'Cash movement amount must be greater than zero.')
    if (entry.paymentMethod !== 'cash') {
      fail('cash_not_confirmed', 'Only an explicitly cash-classified movement can enter the cash book.')
    }
  } else {
    if (entry.amountMinor === 0 || !entry.reversesEntryId || !entry.correctionReason?.trim()) {
      fail('invalid_reversal', 'A reversal requires a positive amount, target entry and correction reason.')
    }
  }
}

function signedAmount(entry: CashBookEntry, original?: CashBookEntry) {
  if (entry.movementType && entry.kind !== 'reversal') {
    return entry.amountMinor * cashBookMovementDefinitions[entry.movementType].direction
  }
  if (entry.kind === 'expense') return -entry.amountMinor
  if (entry.kind === 'reversal') {
    if (!original) fail('reversal_target_missing', 'The entry being reversed does not exist in this register.')
    return original.kind === 'expense' ? entry.amountMinor : -entry.amountMinor
  }
  return entry.amountMinor
}

function validateAppend(
  register: CashBookRegister,
  currentEntries: readonly CashBookEntry[],
  candidate: CashBookEntry,
  requireActive: boolean,
): CashBookEntry[] {
  assertEntryBasics(register, candidate)
  for (const current of currentEntries) assertEntryBasics(register, current)

  const sameRequest = currentEntries.find((entry) => entry.idempotencyKey === candidate.idempotencyKey)
  if (sameRequest) {
    if (sameIdempotentRequest(sameRequest, candidate)) return [...currentEntries]
    fail('idempotency_conflict', 'Idempotency key was already used for a different posting.')
  }
  if (requireActive && !register.active) fail('register_inactive', 'Cannot post to an inactive register.')
  if (currentEntries.some((entry) => entry.id === candidate.id)) {
    fail('duplicate_entry', 'Entry ID already exists in this register.')
  }
  if (candidate.sourceKey && currentEntries.some((entry) => entry.sourceKey === candidate.sourceKey)) {
    fail('duplicate_source', 'This source has already been posted to the cash book.')
  }

  let reversalTarget: CashBookEntry | undefined
  if (candidate.kind === 'reversal') {
    reversalTarget = currentEntries.find((entry) => entry.id === candidate.reversesEntryId)
    if (!reversalTarget) fail('reversal_target_missing', 'The entry being reversed does not exist in this register.')
    if (reversalTarget.kind === 'reversal' || reversalTarget.kind === 'opening') {
      fail('invalid_reversal_target', 'Only a cash income or expense can be reversed.')
    }
    if (reversalTarget.registerId !== candidate.registerId
      || reversalTarget.workspaceId !== candidate.workspaceId
      || reversalTarget.currency.toUpperCase() !== candidate.currency.toUpperCase()) {
      fail('reversal_scope_mismatch', 'Reversal target must belong to the same register, workspace and currency.')
    }
    if (candidate.date < reversalTarget.date) fail('reversal_date_order', 'A reversal cannot predate its original entry.')
    if (candidate.amountMinor !== reversalTarget.amountMinor) {
      fail('partial_reversal', 'Corrections require a full reversal followed by a replacement entry.')
    }
    if (currentEntries.some((entry) => entry.reversesEntryId === reversalTarget?.id)) {
      fail('already_reversed', 'This entry already has a reversal.')
    }
  }

  if (candidate.kind === 'opening' && currentEntries.length > 0) {
    fail('opening_not_first', 'The opening balance must be the first posting in a register.')
  }
  if (currentEntries.length === 0 && candidate.kind !== 'opening') {
    fail('opening_required', 'Record and confirm the opening balance before cash movements.')
  }

  // Evaluate the signed value here as a final check for reversal direction and target.
  signedAmount(candidate, reversalTarget)
  const nextEntries = [...currentEntries, candidate]
  const balance = buildCashBookBalance(register, nextEntries)
  if (balance.negativeBalanceEntryIds.length > 0) {
    fail('negative_balance', 'A cash-book posting cannot create a negative chronological cash balance.')
  }
  return nextEntries
}

export function appendCashBookEntry(
  register: CashBookRegister,
  currentEntries: readonly CashBookEntry[],
  candidate: CashBookEntry,
): CashBookEntry[] {
  return validateAppend(register, currentEntries, candidate, true)
}

export function buildCashBookBalance(
  register: CashBookRegister,
  entries: readonly CashBookEntry[],
): CashBookBalance {
  if (!register.currency.trim()) fail('invalid_register_currency', 'Register currency is required.')

  const ordered = [...entries].sort(compareEntries)
  const rows: CashBookRow[] = []
  const byId = new Map<string, CashBookEntry>()
  const idempotencyKeys = new Set<string>()
  const sourceKeys = new Set<string>()
  const reversedIds = new Set<string>()
  const negativeBalanceEntryIds: string[] = []
  let exactBalanceMinor = BigInt(0)

  for (const [index, entry] of ordered.entries()) {
    assertEntryBasics(register, entry)
    if (byId.has(entry.id)) fail('duplicate_entry', 'Entry ID is duplicated in this register.')
    if (idempotencyKeys.has(entry.idempotencyKey)) fail('duplicate_idempotency_key', 'Idempotency key is duplicated in this register.')
    if (entry.sourceKey && sourceKeys.has(entry.sourceKey)) fail('duplicate_source', 'Source is posted more than once in this register.')

    if (entry.kind === 'opening' && index !== 0) {
      fail('opening_not_first', 'The opening balance must be the first posting in a register.')
    }

    const original = entry.kind === 'reversal'
      ? byId.get(entry.reversesEntryId ?? '')
      : undefined
    if (entry.kind === 'reversal') {
      if (!original) fail('reversal_target_missing', 'The entry being reversed must precede it in this register.')
      if (original.kind === 'reversal' || original.kind === 'opening') {
        fail('invalid_reversal_target', 'Only a cash income or expense can be reversed.')
      }
      if (original.currency.toUpperCase() !== entry.currency.toUpperCase()) {
        fail('reversal_scope_mismatch', 'Reversal target must use the same currency.')
      }
      if (entry.date < original.date) fail('reversal_date_order', 'A reversal cannot predate its original entry.')
      if (entry.amountMinor !== original.amountMinor) {
        fail('partial_reversal', 'Corrections require a full reversal followed by a replacement entry.')
      }
      if (reversedIds.has(original.id)) fail('already_reversed', 'This entry has more than one reversal.')
      reversedIds.add(original.id)
    }

    const signedAmountMinor = signedAmount(entry, original)
    exactBalanceMinor += BigInt(signedAmountMinor)
    if (exactBalanceMinor < BigInt(0)) negativeBalanceEntryIds.push(entry.id)
    if (exactBalanceMinor > BigInt(Number.MAX_SAFE_INTEGER)
      || exactBalanceMinor < BigInt(Number.MIN_SAFE_INTEGER)) {
      fail('balance_out_of_range', 'The calculated balance exceeds the supported exact minor-unit range.')
    }
    rows.push({ entry, signedAmountMinor, balanceMinor: Number(exactBalanceMinor) })
    byId.set(entry.id, entry)
    idempotencyKeys.add(entry.idempotencyKey)
    if (entry.sourceKey) sourceKeys.add(entry.sourceKey)
  }

  return { rows, closingBalanceMinor: Number(exactBalanceMinor), negativeBalanceEntryIds }
}

export function getCashBookPeriodBalance(
  balance: CashBookBalance,
  fromDate: string,
  toDate: string,
): CashBookPeriodBalance {
  if (!validDate(fromDate) || !validDate(toDate) || fromDate > toDate) {
    fail('invalid_period', 'A valid inclusive cash-book date range is required.')
  }
  let openingBalanceMinor = 0
  let closingBalanceMinor = 0
  for (const row of balance.rows) {
    if (row.entry.date < fromDate) openingBalanceMinor = row.balanceMinor
    if (row.entry.date <= toDate) closingBalanceMinor = row.balanceMinor
  }
  return { openingBalanceMinor, closingBalanceMinor }
}
