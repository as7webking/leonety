'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertCircle, Archive, ChevronLeft, ChevronRight, Download, Eye, Pencil, Plus, Printer, Upload } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import { currencyOptions } from '@/lib/currency'
import { trapFocusWithin } from '@/lib/dialog-focus'
import { getIntlLocale } from '@/lib/i18n-shared'
import { buildCashBookBalance, getCashBookPeriodBalance, type CashBookEntry, type CashBookRegister } from '@/lib/cash-book'
import { buildCashBookAnnualSummary, calculateCashCountDifference, getCashBookAnnualRange, getCashBookDatePresetRange, getCashBookMonthRange, type CashBookAnnualSummary, type CashBookDatePreset } from '@/lib/cash-book-controls'
import { buildCashBookOverview } from '@/lib/cash-book-overview'
import { buildCashBookCsv, buildCashBookReceiptIndexCsv } from '@/lib/cash-book-export'
import { buildCashBookPrintModel } from '@/lib/cash-book-print'
import { cashBookMinorToInput, formatCashBookAmount, parseCashBookAmount } from '@/lib/cash-book-money'
import { countCashDenominations, getCashDenominations, type CashDenominationSnapshot } from '@/lib/cash-book-denominations'
import { clearCashBookIdempotencyKey, getCashBookIdempotencyKey } from '@/lib/cash-book-idempotency'
import { CashBookPrintDocument } from '@/components/cash-book/cash-book-print-document'
import { CashBookReconciliationPrintDocument, type CashBookReconciliationPrintModel } from '@/components/cash-book/cash-book-reconciliation-print-document'
import { CashBookPeriodClosurePrintDocument } from '@/components/cash-book/cash-book-period-closure-print-document'
import { CashBookAnnualSummaryPrintDocument } from '@/components/cash-book/cash-book-annual-summary-print-document'
import { CashBookSettingsPanel } from '@/components/cash-book/cash-book-settings-panel'
import { defaultCashBookSettings, formatCashBookReceiptNumberExample, getCashBookDefaultPeriodRange, getCashBookFiscalYearStart, type CashBookSettings } from '@/lib/cash-book-settings'

type RegisterRecord = {
  id: string
  company_id: string
  name: string
  description: string
  currency: string
  active: boolean
  opening_date: string | null
  closing_balance_minor: string
  has_entries: boolean
  closed_through_date: string | null
}

type EntryRecord = {
  invoice_id?: string
  id: string
  company_id: string
  register_id: string
  entry_kind: CashBookEntry['kind']
  entry_date: string
  amount_minor: string | number
  description: string
  receipt_number: string | null
  receipt_reference: string | null
  created_at: string
  created_by: string
  idempotency_key: string
  opening_confirmed: boolean
  reverses_entry_id: string | null
  correction_reason: string | null
  transfer_id: string | null
}

type ReconciliationRecord = {
  id: string
  company_id: string
  register_id: string
  count_date: string
  counted_at: string
  expected_balance_minor: string
  counted_balance_minor: string
  discrepancy_minor: string
  notes: string | null
  discrepancy_reason: string | null
  created_by: string
  idempotency_key: string
  denomination_snapshot?: CashDenominationSnapshot | null
}

type PeriodClosureRecord = {
  id: string
  period_type: 'daily' | 'monthly'
  period_start: string
  period_end: string
  opening_balance_minor: string
  income_total_minor: string
  expense_total_minor: string
  transfer_in_total_minor: string
  transfer_out_total_minor: string
  closing_balance_minor: string
  reconciliation_id: string | null
  reconciliation_status: 'not_reconciled' | 'matched' | 'discrepancy'
  closed_at: string
  closed_by: string
}

type ReconciliationAdjustmentRecord = {
  id: string
  reconciliation_id: string
  ledger_entry_id: string
  adjustment_date: string
  entry_kind: 'income' | 'expense'
  amount_minor: string
  description: string
  reason: string
  created_at: string
  created_by: string
}

type ReceiptAttachmentRecord = {
  id: string
  company_id: string
  register_id: string
  entry_id: string
  original_filename: string
  content_type: string
  size_bytes: number
  uploaded_at: string
  uploaded_by: string
  receipt_date: string | null
  external_receipt_number: string | null
  receipt_description: string | null
  supersedes_receipt_id: string | null
  change_reason: string | null
}

type TransferRecord = {
  id: string
  source_register_id: string
  destination_register_id: string
  transfer_date: string
  amount_minor: string | number
  description: string
  receipt_reference: string
  outgoing_entry_id: string
  incoming_entry_id: string
  reversal_of_transfer_id: string | null
  correction_reason: string | null
}

function localDate() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function localMonth() {
  return localDate().slice(0, 7)
}

function periodBounds(type: 'daily' | 'monthly', value: string) {
  if (!value) return null
  if (type === 'daily') return { start: value, end: value }
  if (!/^\d{4}-\d{2}$/.test(value)) return null
  const [year, month] = value.split('-').map(Number)
  if (month < 1 || month > 12) return null
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { start: `${value}-01`, end: `${value}-${String(lastDay).padStart(2, '0')}` }
}

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00.000Z`))
}

function formatPostedAt(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

function nextDate(value: string | null) {
  if (!value) return undefined
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

function latestRequiredDate(...values: Array<string | null | undefined>) {
  return values.filter((value): value is string => Boolean(value)).sort().at(-1)
}

function absoluteMinor(value: string) {
  const amount = BigInt(value)
  return (amount < BigInt(0) ? -amount : amount).toString()
}

function cashBookChartPolyline(values: readonly string[]) {
  if (!values.length) return ''
  const amounts = values.map((value) => BigInt(value))
  const minimum = amounts.reduce((left, right) => left < right ? left : right)
  const maximum = amounts.reduce((left, right) => left > right ? left : right)
  const spread = maximum - minimum || BigInt(1)
  return amounts.map((value, index) => {
    const x = values.length === 1 ? 320 : 32 + index * 576 / (values.length - 1)
    const scaled = Number((value - minimum) * BigInt(10_000) / spread) / 10_000
    const y = 124 - scaled * 96
    return `${x.toFixed(2)},${y.toFixed(2)}`
  }).join(' ')
}

function toDomainEntry(row: EntryRecord, currency: string): CashBookEntry {
  return {
    id: row.id,
    registerId: row.register_id,
    workspaceId: row.company_id,
    kind: row.entry_kind,
    date: row.entry_date,
    createdAt: row.created_at,
    createdBy: row.created_by,
    currency,
    amountMinor: Number(row.amount_minor),
    description: row.description,
    idempotencyKey: row.idempotency_key,
    transferId: row.transfer_id,
    receiptNumber: row.receipt_number,
    receiptReference: row.receipt_reference,
    paymentMethod: row.entry_kind === 'income' || row.entry_kind === 'expense' ? 'cash' : null,
    openingConfirmed: row.opening_confirmed,
    reversesEntryId: row.reverses_entry_id,
    correctionReason: row.correction_reason,
  }
}

function cashBookErrorKey(error: string) {
  switch (error) {
    case 'addon_entitlement_selection_required': return 'addons.entitlementSelection.restricted'
    case 'addon_restricted_by_entitlement': return 'addons.entitlementSelection.restricted'
    case 'addon_entitlement_unavailable': return 'cashBook.writeError'
    case 'cash_book_period_closed': return 'cashBook.periodClosed'
    case 'cash_book_invalid_date': return 'cashBook.invalidDate'
    case 'cash_book_negative_balance': return 'cashBook.negativeBalance'
    case 'cash_book_balance_out_of_range': return 'cashBook.balanceOutOfRange'
    case 'cash_book_transfer_currency_mismatch': return 'cashBook.transferCurrencyMismatch'
    case 'cash_book_conflict': return 'cashBook.conflict'
    case 'cash_book_register_inactive': return 'cashBook.registerInactive'
    case 'cash_book_invalid_entry': return 'cashBook.invalidEntry'
    case 'receipt_migration_required': return 'cashBook.receiptMigrationRequired'
    case 'receipt_type_unsupported': return 'cashBook.receiptTypeUnsupported'
    case 'receipt_too_large': return 'cashBook.receiptTooLarge'
    case 'receipt_replacement_reason_required':
    case 'invalid_receipt_replacement': return 'cashBook.receiptReplacementReasonRequired'
    case 'receipt_replacement_one_file': return 'cashBook.receiptReplacementOneFile'
    case 'receipt_upload_failed':
    case 'receipt_save_failed': return 'cashBook.receiptUploadFailed'
    default: return error === 'load' ? 'cashBook.loadingError' : 'cashBook.writeError'
  }
}

const inputClass = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-800'
const labelClass = 'grid gap-1.5 text-sm font-medium text-slate-700'

export default function CashBookAddonPage() {
  const { currentCompany, currentCompanyId, loading: workspaceLoading } = useCompany()
  const { locale, t } = useI18n()
  const intlLocale = getIntlLocale(locale)
  const [registers, setRegisters] = useState<RegisterRecord[]>([])
  const [entries, setEntries] = useState<EntryRecord[]>([])
  const [loadedLedger, setLoadedLedger] = useState<{ workspaceId: string; registerId: string } | null>(null)
  const invoiceLinks = useMemo(() => new Map(entries.map(entry => [entry.id, entry.invoice_id])), [entries])
  const [reconciliations, setReconciliations] = useState<ReconciliationRecord[]>([])
  const [reconciliationAdjustments, setReconciliationAdjustments] = useState<ReconciliationAdjustmentRecord[]>([])
  const [periodClosures, setPeriodClosures] = useState<PeriodClosureRecord[]>([])
  const [receiptAttachments, setReceiptAttachments] = useState<ReceiptAttachmentRecord[]>([])
  const [transfers, setTransfers] = useState<TransferRecord[]>([])
  const [transfersAvailable, setTransfersAvailable] = useState(false)
  const [controlsAvailable, setControlsAvailable] = useState(false)
  const [denominationCountingAvailable, setDenominationCountingAvailable] = useState(false)
  const [receiptAttachmentsAvailable, setReceiptAttachmentsAvailable] = useState(false)
  const [selectedRegisterId, setSelectedRegisterId] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [canOperate, setCanOperate] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [registerName, setRegisterName] = useState('')
  const [registerDescription, setRegisterDescription] = useState('')
  const [registerCurrency, setRegisterCurrency] = useState(currentCompany?.currency ?? 'EUR')
  const [registerDialog, setRegisterDialog] = useState<'create' | 'edit' | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<RegisterRecord | null>(null)
  const [kind, setKind] = useState<CashBookEntry['kind']>('income')
  const [entryDate, setEntryDate] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [receiptReference, setReceiptReference] = useState('')
  const [receiptNumber, setReceiptNumber] = useState('')
  const [transferDestinationId, setTransferDestinationId] = useState('')
  const [transferDate, setTransferDate] = useState('')
  const [transferAmount, setTransferAmount] = useState('')
  const [transferDescription, setTransferDescription] = useState('')
  const [transferReceiptReference, setTransferReceiptReference] = useState('')
  const [transferTarget, setTransferTarget] = useState<TransferRecord | null>(null)
  const [transferCorrectionReason, setTransferCorrectionReason] = useState('')
  const [openingConfirmed, setOpeningConfirmed] = useState(false)
  const [fromDate, setFromDate] = useState(() => `${localDate().slice(0, 7)}-01`)
  const [toDate, setToDate] = useState(localDate)
  const [correctionTarget, setCorrectionTarget] = useState<EntryRecord | null>(null)
  const [reverseOnly, setReverseOnly] = useState(false)
  const [correctionDate, setCorrectionDate] = useState('')
  const [correctionKind, setCorrectionKind] = useState<'income' | 'expense'>('income')
  const [correctionAmount, setCorrectionAmount] = useState('')
  const [correctionDescription, setCorrectionDescription] = useState('')
  const [correctionReason, setCorrectionReason] = useState('')
  const [correctionReceiptNumber, setCorrectionReceiptNumber] = useState('')
  const [correctionReceiptReference, setCorrectionReceiptReference] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<'date_asc' | 'date_desc' | 'amount_asc' | 'amount_desc' | 'title_asc' | 'title_desc'>('date_asc')
  const [pageSize, setPageSize] = useState(25)
  const [page, setPage] = useState(1)
  const [csvFormat, setCsvFormat] = useState<'standard' | 'german'>(defaultCashBookSettings.csvFormat)
  const [cashBookSettings, setCashBookSettings] = useState<CashBookSettings>({ ...defaultCashBookSettings })
  const [settingsWorkspaceId, setSettingsWorkspaceId] = useState('')
  const appliedSettingsWorkspaceRef = useRef<string | null>(null)
  const [exportMonth, setExportMonth] = useState(() => localDate().slice(0, 7))
  const [countDate, setCountDate] = useState('')
  const [countedAmount, setCountedAmount] = useState('')
  const [countByDenominations, setCountByDenominations] = useState(false)
  const [denominationQuantities, setDenominationQuantities] = useState<Record<string, string>>({})
  const [countNotes, setCountNotes] = useState('')
  const [countDiscrepancyReason, setCountDiscrepancyReason] = useState('')
  const [adjustmentTargetId, setAdjustmentTargetId] = useState('')
  const [adjustmentDate, setAdjustmentDate] = useState('')
  const [adjustmentDescription, setAdjustmentDescription] = useState('')
  const [adjustmentReason, setAdjustmentReason] = useState('')
  const [periodType, setPeriodType] = useState<'daily' | 'monthly'>('daily')
  const [periodValue, setPeriodValue] = useState('')
  const [periodReconciliationId, setPeriodReconciliationId] = useState('')
  const [annualPeriodStart, setAnnualPeriodStart] = useState(() => `${localDate().slice(0, 4)}-01-01`)
  const [printReconciliationId, setPrintReconciliationId] = useState('')
  const [printPeriodClosureId, setPrintPeriodClosureId] = useState('')
  const [printAnnualSummary, setPrintAnnualSummary] = useState(false)
  const [confirmClosePeriod, setConfirmClosePeriod] = useState(false)
  const workspaceIdRef = useRef(currentCompanyId)
  const registerRequestRef = useRef(0)
  const entriesRequestRef = useRef(0)
  const idempotencyRef = useRef(new Map<string, { signature: string; key: string }>())
  const registerDialogRef = useRef<HTMLDivElement | null>(null)
  const registerNameRef = useRef<HTMLInputElement | null>(null)
  const registerDialogTitleId = useId()
  const registerDialogOpenerRef = useRef<HTMLElement | null>(null)
  const pendingRef = useRef(pending)
  useBodyScrollLock(Boolean(registerDialog))
  workspaceIdRef.current = currentCompanyId
  pendingRef.current = pending
  const workspaceSettings = settingsWorkspaceId === currentCompanyId ? cashBookSettings : defaultCashBookSettings
  const workspaceCsvFormat = settingsWorkspaceId === currentCompanyId ? csvFormat : defaultCashBookSettings.csvFormat

  const handleSettingsLoaded = useCallback((settings: CashBookSettings, workspaceId: string) => {
    setCashBookSettings(settings)
    setSettingsWorkspaceId(workspaceId)
    setCsvFormat(settings.csvFormat)
  }, [])

  const selectedRegister = registers.find((item) => item.id === selectedRegisterId) ?? null

  useEffect(() => {
    if (!registerDialog) return
    registerNameRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pendingRef.current) {
        event.preventDefault()
        setRegisterDialog(null)
      } else if (event.key === 'Tab' && registerDialogRef.current) {
        trapFocusWithin(registerDialogRef.current, event)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (registerDialogOpenerRef.current?.isConnected) registerDialogOpenerRef.current.focus()
    }
  }, [registerDialog])

  useEffect(() => {
    if (!printReconciliationId && !printPeriodClosureId && !printAnnualSummary) return
    const timer = window.setTimeout(() => window.print(), 80)
    const onAfterPrint = () => { setPrintReconciliationId(''); setPrintPeriodClosureId(''); setPrintAnnualSummary(false) }
    window.addEventListener('afterprint', onAfterPrint)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('afterprint', onAfterPrint)
    }
  }, [printReconciliationId, printPeriodClosureId, printAnnualSummary])

  const loadRegisters = useCallback(async (workspaceId: string) => {
    const requestId = ++registerRequestRef.current
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/kassenbuch?workspaceId=${encodeURIComponent(workspaceId)}`, { cache: 'no-store' })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error ?? 'load_failed')
      if (workspaceIdRef.current !== workspaceId || registerRequestRef.current !== requestId) return
      setRegisters(result.registers ?? [])
      setEnabled(result.enabled === true)
      setCanOperate(result.operational === true)
      setControlsAvailable(result.controlsAvailable === true)
      setDenominationCountingAvailable(false)
      setSelectedRegisterId((current) => (result.registers ?? []).some((item: RegisterRecord) => item.id === current)
        ? current
        : result.registers?.[0]?.id ?? '')
      setEntries([])
      setReconciliations([])
      setReconciliationAdjustments([])
      setPeriodClosures([])
      setReceiptAttachments([])
      setTransfers([])
      setTransfersAvailable(false)
      setReceiptAttachmentsAvailable(result.receiptAttachmentsAvailable === true)
      setDenominationCountingAvailable(false)
    } catch {
      if (workspaceIdRef.current !== workspaceId || registerRequestRef.current !== requestId) return
      setRegisters([])
      setEntries([])
      setReconciliations([])
      setReconciliationAdjustments([])
      setPeriodClosures([])
      setReceiptAttachments([])
      setTransfers([])
      setTransfersAvailable(false)
      setReceiptAttachmentsAvailable(false)
      setControlsAvailable(false)
      setDenominationCountingAvailable(false)
      setCanOperate(false)
      setError('load')
    } finally {
      if (workspaceIdRef.current === workspaceId && registerRequestRef.current === requestId) setLoading(false)
    }
  }, [])

  const loadEntries = useCallback(async (workspaceId: string, registerId: string) => {
    const requestId = ++entriesRequestRef.current
    setLoadedLedger(null)
    if (!registerId) {
      setEntries([])
      setReconciliations([])
      setReconciliationAdjustments([])
      setPeriodClosures([])
      setReceiptAttachments([])
      setTransfers([])
      setTransfersAvailable(false)
      setReceiptAttachmentsAvailable(false)
      setControlsAvailable(false)
      setDenominationCountingAvailable(false)
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/kassenbuch?workspaceId=${encodeURIComponent(workspaceId)}&registerId=${encodeURIComponent(registerId)}`, { cache: 'no-store' })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error ?? 'load_failed')
      if (workspaceIdRef.current !== workspaceId || entriesRequestRef.current !== requestId) return
      setEntries(result.entries ?? [])
      setLoadedLedger({ workspaceId, registerId })
      setReconciliations(result.reconciliations ?? [])
      setReconciliationAdjustments(result.reconciliationAdjustments ?? [])
      setPeriodClosures(result.periodClosures ?? [])
      setReceiptAttachments(result.receiptAttachments ?? [])
      setTransfers(result.transfers ?? [])
      setTransfersAvailable(result.transfersAvailable === true)
      setReceiptAttachmentsAvailable(result.receiptAttachmentsAvailable === true)
      setControlsAvailable(result.controlsAvailable === true)
      setDenominationCountingAvailable(result.denominationCountingAvailable === true)
      setEnabled(result.enabled === true)
      setCanOperate(result.operational === true)
    } catch {
      if (workspaceIdRef.current !== workspaceId || entriesRequestRef.current !== requestId) return
      setEntries([])
      setReconciliations([])
      setReconciliationAdjustments([])
      setPeriodClosures([])
      setReceiptAttachments([])
      setTransfers([])
      setTransfersAvailable(false)
      setReceiptAttachmentsAvailable(false)
      setControlsAvailable(false)
      setDenominationCountingAvailable(false)
      setCanOperate(false)
      setError('load')
    } finally {
      if (workspaceIdRef.current === workspaceId && entriesRequestRef.current === requestId) setLoading(false)
    }
  }, [])

  useEffect(() => {
    setRegisters([])
    setEntries([])
    setReconciliations([])
    setReconciliationAdjustments([])
    setPeriodClosures([])
    setReceiptAttachments([])
    setTransfers([])
    setTransfersAvailable(false)
    setReceiptAttachmentsAvailable(false)
    setControlsAvailable(false)
    setDenominationCountingAvailable(false)
    setSelectedRegisterId('')
    setCashBookSettings({ ...defaultCashBookSettings })
    setSettingsWorkspaceId('')
    appliedSettingsWorkspaceRef.current = null
    setEnabled(false)
    setCanOperate(false)
    setError('')
    setMessage('')
    setRegisterName('')
    setRegisterDescription('')
    setRegisterCurrency(currentCompany?.currency ?? 'EUR')
    setRegisterDialog(null)
    setArchiveTarget(null)
    setKind('income')
    setEntryDate('')
    setAmount('')
    setDescription('')
    setReceiptReference('')
    setReceiptNumber('')
    setTransferDestinationId('')
    setTransferDate('')
    setTransferAmount('')
    setTransferDescription('')
    setTransferReceiptReference('')
    setTransferTarget(null)
    setTransferCorrectionReason('')
    setOpeningConfirmed(false)
    setCorrectionTarget(null)
    setCorrectionDate('')
    setCorrectionAmount('')
    setCorrectionDescription('')
    setCorrectionReason('')
    setCorrectionReceiptNumber('')
    setCorrectionReceiptReference('')
    setConfirmClosePeriod(false)
    setCountDate('')
    setCountedAmount('')
    setCountByDenominations(false)
    setDenominationQuantities({})
    setCountNotes('')
    setCountDiscrepancyReason('')
    setAdjustmentTargetId('')
    setAdjustmentDate('')
    setAdjustmentDescription('')
    setAdjustmentReason('')
    setPeriodType('daily')
    setPeriodValue('')
    setPeriodReconciliationId('')
    setPrintReconciliationId('')
    setPrintPeriodClosureId('')
    setSearchQuery('')
    setSortOrder('date_asc')
    setPage(1)
    setPageSize(25)
    idempotencyRef.current.clear()
    if (currentCompanyId) void loadRegisters(currentCompanyId)
  }, [currentCompanyId, currentCompany?.currency, loadRegisters])

  useEffect(() => {
    if (!currentCompanyId || settingsWorkspaceId !== currentCompanyId || loading || registers.length === 0
      || appliedSettingsWorkspaceRef.current === currentCompanyId) return
    const query = new URLSearchParams(window.location.search)
    const linked = registers.find(register => register.id === query.get('registerId'))
    const configured = linked ?? registers.find((register) => register.id === workspaceSettings.defaultRegisterId && register.active)
    const target = configured ?? registers.find((register) => register.id === selectedRegisterId) ?? registers[0]
    if (configured) setSelectedRegisterId(configured.id)
    const range = getCashBookDefaultPeriodRange(
      workspaceSettings.defaultReportingPeriod,
      localDate(),
      target.opening_date,
      workspaceSettings.fiscalYearStartMonth,
    )
    const safeStart = target.opening_date && range.start < target.opening_date ? target.opening_date : range.start
    setFromDate(safeStart)
    setToDate(range.end < safeStart ? safeStart : range.end)
    const date = query.get('date') ?? ''
    const entryId = query.get('entryId') ?? ''
    if (linked && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^[a-f0-9-]{36}$/i.test(entryId)) {
      setFromDate(date)
      setToDate(date)
      setSearchQuery(entryId)
    }
    setAnnualPeriodStart(getCashBookFiscalYearStart(localDate(), workspaceSettings.fiscalYearStartMonth))
    setCountByDenominations(workspaceSettings.reconciliationInput === 'denominations' && target.currency.toUpperCase() === 'EUR')
    appliedSettingsWorkspaceRef.current = currentCompanyId
  }, [workspaceSettings, currentCompanyId, loading, registers, selectedRegisterId, settingsWorkspaceId])

  useEffect(() => {
    if (currentCompanyId && selectedRegisterId) void loadEntries(currentCompanyId, selectedRegisterId)
  }, [currentCompanyId, selectedRegisterId, loadEntries])

  useEffect(() => {
    setCountByDenominations(workspaceSettings.reconciliationInput === 'denominations' && selectedRegister?.currency.toUpperCase() === 'EUR')
    setCountedAmount('')
    setDenominationQuantities(Object.fromEntries(
      (getCashDenominations(selectedRegister?.currency ?? '') ?? []).map((item) => [item.minor, '0']),
    ))
  }, [workspaceSettings.reconciliationInput, selectedRegisterId, selectedRegister?.currency])

  useEffect(() => {
    if (!selectedRegisterId) return
    const fiscalYearStart = getCashBookFiscalYearStart(localDate(), workspaceSettings.fiscalYearStartMonth)
    setAnnualPeriodStart(selectedRegister?.opening_date && selectedRegister.opening_date > fiscalYearStart
      ? selectedRegister.opening_date
      : fiscalYearStart)
  }, [workspaceSettings.fiscalYearStartMonth, selectedRegisterId, selectedRegister?.opening_date])

  useEffect(() => setPage(1), [fromDate, toDate, searchQuery, sortOrder, pageSize, selectedRegisterId])

  const domainRegister: CashBookRegister | null = useMemo(() => selectedRegister && currentCompanyId ? {
    id: selectedRegister.id,
    workspaceId: currentCompanyId,
    currency: selectedRegister.currency,
    active: selectedRegister.active,
  } : null, [selectedRegister, currentCompanyId])
  const domainEntries = useMemo(() => selectedRegister
    ? entries.map((row) => toDomainEntry(row, selectedRegister.currency))
    : [], [entries, selectedRegister])
  // Selection changes before the new ledger arrives. Never price the old ledger against the new register.
  const balance = useMemo(() => domainRegister && loadedLedger?.registerId === domainRegister.id
    && loadedLedger.workspaceId === domainRegister.workspaceId
    ? buildCashBookBalance(domainRegister, domainEntries)
    : null, [domainEntries, domainRegister, loadedLedger])
  const registerOpeningBalance = balance?.rows.find((row) => row.entry.kind === 'opening')?.entry.amountMinor
  const needsOpeningBalance = Boolean(balance && selectedRegister && !selectedRegister.has_entries && balance.rows.length === 0)
  const postingKind: CashBookEntry['kind'] = needsOpeningBalance ? 'opening' : kind
  const transferDestinations = selectedRegister
    ? registers.filter((register) => register.active && register.id !== selectedRegister.id && register.currency === selectedRegister.currency)
    : []
  const periodValid = Boolean(fromDate && toDate && fromDate <= toDate)
  const periodRows = balance?.rows.filter((row) => periodValid && row.entry.date >= fromDate && row.entry.date <= toDate) ?? []
  const periodBalance = balance && periodValid ? getCashBookPeriodBalance(balance, fromDate, toDate) : null
  const overview = useMemo(() => balance && periodValid && balance.rows.some((row) => row.entry.kind === 'opening')
    ? buildCashBookOverview(balance, domainEntries, fromDate, toDate)
    : null, [balance, domainEntries, fromDate, periodValid, toDate])
  function applyDatePreset(preset: CashBookDatePreset) {
    const range = getCashBookDatePresetRange(preset, localDate())
    setFromDate(range.start)
    setToDate(range.end)
  }
  const receiptsByEntry = useMemo(() => receiptAttachments.reduce<Record<string, ReceiptAttachmentRecord[]>>((result, attachment) => {
    result[attachment.entry_id] = [...(result[attachment.entry_id] ?? []), attachment]
    return result
  }, {}), [receiptAttachments])
  const missingReceiptCount = periodRows.filter(({ entry }) => {
    if (entry.kind === 'opening') return false
    const linkedReceipts = receiptsByEntry[entry.id] ?? []
    return !entry.receiptNumber?.trim()
      && !entry.receiptReference?.trim()
      && linkedReceipts.length === 0
      && !linkedReceipts.some((receipt) => receipt.external_receipt_number?.trim())
  }).length
  const latestReconciliation = reconciliations[0] ?? null
  const latestPeriodClosure = periodClosures[0] ?? null
  const unresolvedReconciliations = reconciliations.filter((item) => item.discrepancy_minor !== '0'
    && !reconciliationAdjustments.some((adjustment) => adjustment.reconciliation_id === item.id))
  const receiptAttachmentsByEntry = useMemo(() => Object.fromEntries(Object.entries(receiptsByEntry)
    .map(([entryId, attachments]) => [entryId, attachments.map((attachment) => attachment.original_filename)])), [receiptsByEntry])
  const receiptDocumentsByEntry = useMemo(() => Object.fromEntries(Object.entries(receiptsByEntry)
    .map(([entryId, attachments]) => [entryId, attachments.map((attachment) => ({
      filename: attachment.original_filename,
      receiptDate: attachment.receipt_date,
      externalReceiptNumber: attachment.external_receipt_number,
      description: attachment.receipt_description,
      supersedesReceiptId: attachment.supersedes_receipt_id,
      changeReason: attachment.change_reason,
    }))])), [receiptsByEntry])
  const normalizedSearch = searchQuery.trim().toLocaleLowerCase(locale)
  const searchedRows = periodRows.filter(({ entry }) => !normalizedSearch || [
    entry.id, entry.description, entry.receiptNumber, entry.receiptReference, entry.date, entry.kind,
    ...(receiptsByEntry[entry.id] ?? []).flatMap((receipt) => [
      receipt.original_filename, receipt.receipt_date, receipt.external_receipt_number,
      receipt.receipt_description, receipt.change_reason,
    ]),
  ].some((value) => value?.toLocaleLowerCase(locale).includes(normalizedSearch)))
  const sortedRows = [...searchedRows].sort((left, right) => {
    const dateCompare = left.entry.date.localeCompare(right.entry.date)
    const chronologicalTie = left.entry.createdAt.localeCompare(right.entry.createdAt)
      || left.entry.id.localeCompare(right.entry.id)
    if (sortOrder.startsWith('date_')) {
      const direction = sortOrder === 'date_asc' ? 1 : -1
      return dateCompare === 0 ? chronologicalTie : dateCompare * direction
    }
    const primary = sortOrder.startsWith('amount_')
      ? BigInt(left.signedAmountMinor) < BigInt(right.signedAmountMinor) ? -1
        : BigInt(left.signedAmountMinor) > BigInt(right.signedAmountMinor) ? 1 : 0
      : left.entry.description.localeCompare(right.entry.description, intlLocale, { sensitivity: 'base' })
    return primary === 0 ? dateCompare || chronologicalTie : primary * (sortOrder.endsWith('_asc') ? 1 : -1)
  })
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const visibleRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const invalidEntryDate = Boolean(selectedRegister && entryDate && postingKind !== 'opening' && (
    (selectedRegister.opening_date && entryDate < selectedRegister.opening_date)
    || (selectedRegister.closed_through_date && entryDate <= selectedRegister.closed_through_date)
  ))
  const invalidCorrectionDate = Boolean(selectedRegister && correctionTarget && correctionDate && (
    correctionDate < correctionTarget.entry_date
    || (selectedRegister.opening_date && correctionDate < selectedRegister.opening_date)
    || (selectedRegister.closed_through_date && correctionDate <= selectedRegister.closed_through_date)
  ))
  const printModel = balance && selectedRegister && currentCompany && periodValid
    ? buildCashBookPrintModel({
      balance,
      workspaceName: currentCompany.name,
      registerName: selectedRegister.name,
      currency: selectedRegister.currency,
      periodStart: fromDate,
      periodEnd: toDate,
      receiptAttachmentsByEntry,
      receiptDocumentsByEntry,
    })
    : null
  const denominationConfig = selectedRegister ? getCashDenominations(selectedRegister.currency) : null
  const denominationCount = countByDenominations && selectedRegister
    ? (() => { try { return countCashDenominations(selectedRegister.currency, denominationQuantities) } catch { return null } })()
    : null
  const countAmountMinor = selectedRegister
    ? countByDenominations
      ? denominationCount?.countedBalanceMinor ?? null
      : countedAmount.trim()
        ? (() => { try { return String(parseCashBookAmount(countedAmount, selectedRegister.currency)) } catch { return null } })()
        : null
    : null
  const countExpectedMinor = countDate && balance
    ? balance.rows.filter((row) => row.entry.date <= countDate).at(-1)?.balanceMinor ?? 0
    : null
  const countDateValid = Boolean(selectedRegister?.opening_date && countDate
    && countDate >= selectedRegister.opening_date && countDate <= localDate())
  const countDifference = countAmountMinor !== null && countExpectedMinor !== null
    ? calculateCashCountDifference(countExpectedMinor, countAmountMinor)
    : null
  const closureBounds = periodBounds(periodType, periodValue)
  const closureDateValid = Boolean(closureBounds && selectedRegister?.opening_date
    && closureBounds.end >= selectedRegister.opening_date && closureBounds.end <= localDate()
    && (periodType === 'monthly' || closureBounds.start >= selectedRegister.opening_date))
  const matchingReconciliations = closureBounds
    ? reconciliations.filter((item) => item.count_date === closureBounds.end)
    : []
  let annualSummary: CashBookAnnualSummary | null = null
  let annualRange: { start: string; end: string } | null = null
  if (balance && selectedRegister?.opening_date && annualPeriodStart >= selectedRegister.opening_date) {
    try {
      annualRange = getCashBookAnnualRange(annualPeriodStart, localDate())
      annualSummary = buildCashBookAnnualSummary(balance, domainEntries, selectedRegister.opening_date, annualRange.start, localDate())
    } catch {
      annualRange = null
      annualSummary = null
    }
  }
  const selectedReconciliationForPrint = reconciliations.find((item) => item.id === printReconciliationId)
  const adjustmentTarget = reconciliations.find((item) => item.id === adjustmentTargetId) ?? null
  const adjustmentForPrint = selectedReconciliationForPrint
    ? reconciliationAdjustments.find((item) => item.reconciliation_id === selectedReconciliationForPrint.id) ?? null
    : null
  const adjustmentDateValid = Boolean(adjustmentTarget && adjustmentDate
    && adjustmentDate >= adjustmentTarget.count_date
    && (!selectedRegister?.closed_through_date || adjustmentDate > selectedRegister.closed_through_date)
    && (!selectedRegister?.opening_date || adjustmentDate >= selectedRegister.opening_date)
    && adjustmentDate <= localDate())
  const reconciliationPrintModel: CashBookReconciliationPrintModel | null = selectedReconciliationForPrint && selectedRegister && currentCompany
    ? {
      workspaceName: currentCompany.name,
      registerName: selectedRegister.name,
      currency: selectedRegister.currency,
      countDate: selectedReconciliationForPrint.count_date,
      countedAt: selectedReconciliationForPrint.counted_at,
      expectedBalanceMinor: selectedReconciliationForPrint.expected_balance_minor,
      countedBalanceMinor: selectedReconciliationForPrint.counted_balance_minor,
      discrepancyMinor: selectedReconciliationForPrint.discrepancy_minor,
      notes: selectedReconciliationForPrint.notes,
      discrepancyReason: selectedReconciliationForPrint.discrepancy_reason,
      responsibleUser: selectedReconciliationForPrint.created_by,
      denominationSnapshot: selectedReconciliationForPrint.denomination_snapshot ?? null,
      adjustment: adjustmentForPrint ? {
        date: adjustmentForPrint.adjustment_date,
        amountMinor: adjustmentForPrint.amount_minor,
        kind: adjustmentForPrint.entry_kind,
        ledgerEntryId: adjustmentForPrint.ledger_entry_id,
        reason: adjustmentForPrint.reason,
      } : null,
    }
    : null
  const selectedClosureForPrint = periodClosures.find((item) => item.id === printPeriodClosureId)
  const periodClosurePrintModel = selectedClosureForPrint && selectedRegister && currentCompany
    ? {
      workspaceName: currentCompany.name,
      registerName: selectedRegister.name,
      currency: selectedRegister.currency,
      periodStart: selectedClosureForPrint.period_start,
      periodEnd: selectedClosureForPrint.period_end,
      openingBalanceMinor: selectedClosureForPrint.opening_balance_minor,
      incomeTotalMinor: selectedClosureForPrint.income_total_minor,
      expenseTotalMinor: selectedClosureForPrint.expense_total_minor,
      transferInTotalMinor: selectedClosureForPrint.transfer_in_total_minor,
      transferOutTotalMinor: selectedClosureForPrint.transfer_out_total_minor,
      closingBalanceMinor: selectedClosureForPrint.closing_balance_minor,
      reconciliationStatus: selectedClosureForPrint.reconciliation_status,
      closedAt: selectedClosureForPrint.closed_at,
      closedBy: selectedClosureForPrint.closed_by,
    }
    : null
  const annualSummaryPrintModel = printAnnualSummary && annualSummary && annualRange && selectedRegister && currentCompany
    ? {
      ...annualSummary,
      workspaceName: currentCompany.name,
      registerName: selectedRegister.name,
      currency: selectedRegister.currency,
      generatedAt: new Date().toISOString(),
      reconciliationReferences: [...new Set(periodClosures
        .filter((item) => item.period_end >= annualRange!.start && item.period_end <= annualRange!.end && item.reconciliation_id)
        .map((item) => item.reconciliation_id as string))],
    }
    : null
  const canPost = Boolean(canOperate && selectedRegister?.active && !pending && !loading && !error)

  function getIdempotencyKey(scope: string, signature: string) {
    return getCashBookIdempotencyKey(
      scope,
      signature,
      idempotencyRef.current,
      () => typeof window === 'undefined' ? undefined : window.sessionStorage,
      () => crypto.randomUUID(),
    )
  }

  function clearIdempotencyKey(scope: string) {
    clearCashBookIdempotencyKey(
      scope,
      idempotencyRef.current,
      () => typeof window === 'undefined' ? undefined : window.sessionStorage,
    )
  }

  async function mutate(url: string, payload: Record<string, unknown>, idempotencyScope?: string, method: 'POST' | 'PUT' = 'POST') {
    setPending(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (idempotencyScope && result?.error === 'cash_book_conflict') clearIdempotencyKey(idempotencyScope)
        setError(typeof result?.error === 'string' ? result.error : 'write')
        throw new Error('write_failed')
      }
      if (idempotencyScope) clearIdempotencyKey(idempotencyScope)
      setMessage('saved')
      if (currentCompanyId) {
        if (url.endsWith('/registers')) {
          await loadRegisters(currentCompanyId)
          if (method === 'PUT' && selectedRegisterId) await loadEntries(currentCompanyId, selectedRegisterId)
        }
        else if (selectedRegisterId) await loadEntries(currentCompanyId, selectedRegisterId)
      }
      return result
    } catch {
      setError((current) => current || 'write')
      return null
    } finally {
      setPending(false)
    }
  }

  async function createRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId) return
    const created = await mutate('/api/kassenbuch/registers', {
      workspaceId: currentCompanyId, name: registerName, description: registerDescription, currency: registerCurrency,
    })
    if (created) {
      setRegisterName('')
      setRegisterDescription('')
      setRegisterDialog(null)
      if (typeof created.registerId === 'string') setSelectedRegisterId(created.registerId)
    }
  }

  function openCreateRegister() {
    registerDialogOpenerRef.current = document.activeElement as HTMLElement | null
    setRegisterName('')
    setRegisterDescription('')
    setRegisterCurrency(currentCompany?.currency ?? 'EUR')
    setRegisterDialog('create')
  }

  function openEditRegister(register: RegisterRecord) {
    registerDialogOpenerRef.current = document.activeElement as HTMLElement | null
    setRegisterName(register.name)
    setRegisterDescription(register.description ?? '')
    setRegisterCurrency(register.currency)
    setSelectedRegisterId(register.id)
    setRegisterDialog('edit')
  }

  async function saveRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (registerDialog === 'create') {
      await createRegister(event)
      return
    }
    if (!currentCompanyId || !selectedRegister) return
    const saved = await mutate('/api/kassenbuch/registers', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      name: registerName,
      description: registerDescription,
      currency: registerCurrency,
    }, undefined, 'PUT')
    if (saved) setRegisterDialog(null)
  }

  async function toggleRegister(register: RegisterRecord) {
    if (!currentCompanyId) return false
    setPending(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/kassenbuch/registers', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: currentCompanyId, registerId: register.id, active: !register.active }),
      })
      if (!response.ok) throw new Error('write_failed')
      setMessage('saved')
      await loadRegisters(currentCompanyId)
      if (selectedRegisterId === register.id) await loadEntries(currentCompanyId, register.id)
      return true
    } catch {
      setError('write')
      return false
    } finally {
      setPending(false)
    }
  }

  async function postEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister) return
    let amountMinor: number
    try {
      amountMinor = parseCashBookAmount(amount, selectedRegister.currency)
    } catch {
      setError('write')
      return
    }
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, registerId: selectedRegister.id, kind: postingKind, date: entryDate,
      amountMinor, description: description.trim(), receiptReference: receiptReference.trim() || null,
      receiptNumber: receiptNumber.trim() || null,
      openingConfirmed,
    })
    const scope = `entry:${currentCompanyId}:${selectedRegister.id}`
    const created = await mutate('/api/kassenbuch/entries', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      kind: postingKind,
      date: entryDate,
      amountMinor,
      description,
      receiptNumber: receiptNumber || null,
      receiptReference: receiptReference || null,
      idempotencyKey: getIdempotencyKey(scope, signature),
      openingConfirmed,
    }, scope)
    if (created) {
      if (needsOpeningBalance) setMessage('setup_complete')
      setAmount('')
      setDescription('')
      setReceiptNumber('')
      setReceiptReference('')
      setOpeningConfirmed(false)
    }
  }

  async function postTransfer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister) return
    const sourceRegisterId = transferTarget?.destination_register_id ?? selectedRegister.id
    const destinationRegisterId = transferTarget?.source_register_id ?? transferDestinationId
    let amountMinor: number
    try {
      amountMinor = parseCashBookAmount(transferAmount, selectedRegister.currency)
    } catch {
      setError('write')
      return
    }
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, sourceRegisterId, destinationRegisterId, date: transferDate,
      amountMinor, description: transferDescription.trim(), receiptReference: transferReceiptReference.trim(),
      reversalOfTransferId: transferTarget?.id ?? null, correctionReason: transferCorrectionReason.trim() || null,
    })
    const scope = `transfer:${currentCompanyId}:${sourceRegisterId}:${destinationRegisterId}:${transferTarget?.id ?? 'new'}`
    const saved = await mutate('/api/kassenbuch/transfers', {
      workspaceId: currentCompanyId,
      sourceRegisterId,
      destinationRegisterId,
      date: transferDate,
      amountMinor,
      description: transferDescription,
      receiptReference: transferReceiptReference,
      reversalOfTransferId: transferTarget?.id ?? null,
      correctionReason: transferTarget ? transferCorrectionReason : null,
      idempotencyKey: getIdempotencyKey(scope, signature),
    }, scope)
    if (saved) {
      setTransferTarget(null)
      setTransferAmount('')
      setTransferDescription('')
      setTransferReceiptReference('')
      setTransferCorrectionReason('')
      setTransferDate(localDate())
    }
  }

  function prepareTransferReversal(transfer: TransferRecord) {
    const source = registers.find((register) => register.id === transfer.destination_register_id)
    if (!source) return
    setSelectedRegisterId(source.id)
    setTransferTarget(transfer)
    setTransferAmount(cashBookMinorToInput(transfer.amount_minor, source.currency))
    setTransferDescription(transfer.description)
    setTransferReceiptReference(transfer.receipt_reference)
    setTransferCorrectionReason('')
    setTransferDate(localDate())
    setTransferDestinationId(transfer.source_register_id)
  }

  async function postCorrection(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister || !correctionTarget) return
    let replacementAmountMinor: number
    try {
      replacementAmountMinor = reverseOnly ? 0 : parseCashBookAmount(correctionAmount, selectedRegister.currency)
    } catch {
      setError('write')
      return
    }
    const payload = {
      workspaceId: currentCompanyId, registerId: selectedRegister.id, originalEntryId: correctionTarget.id,
      date: correctionDate, reason: correctionReason.trim(),
      ...(reverseOnly ? { reverseOnly: true } : {
        replacementKind: correctionKind, replacementAmountMinor,
        replacementDescription: correctionDescription.trim(), receiptNumber: correctionReceiptNumber.trim() || null,
        receiptReference: correctionReceiptReference.trim() || null,
      }),
    }
    const signature = JSON.stringify(payload)
    const scope = `correction:${currentCompanyId}:${selectedRegister.id}:${correctionTarget.id}`
    const saved = await mutate('/api/kassenbuch/corrections', {
      ...payload,
      idempotencyKey: getIdempotencyKey(scope, signature),
    }, scope)
    if (saved) {
      setCorrectionTarget(null)
      setCorrectionAmount('')
      setCorrectionDescription('')
      setCorrectionReason('')
      setCorrectionReceiptNumber('')
      setCorrectionReceiptReference('')
    }
  }

  async function saveCashCount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister || countAmountMinor === null || !countDateValid) return
    if (countDifference !== '0' && !countDiscrepancyReason.trim()) return
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, registerId: selectedRegister.id, countDate,
      countedBalanceMinor: countAmountMinor, notes: countNotes.trim() || null,
      discrepancyReason: countDiscrepancyReason.trim() || null,
      denominationSnapshot: denominationCount?.snapshot ?? null,
    })
    const scope = `count:${currentCompanyId}:${selectedRegister.id}`
    const saved = await mutate('/api/kassenbuch/reconciliations', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      countDate,
      countedBalanceMinor: countAmountMinor,
      denominationSnapshot: denominationCount?.snapshot ?? null,
      notes: countNotes || null,
      discrepancyReason: countDiscrepancyReason || null,
      idempotencyKey: getIdempotencyKey(scope, signature),
    }, scope)
    if (saved) {
      setCountedAmount('')
      setCountByDenominations(false)
      setDenominationQuantities(Object.fromEntries((denominationConfig ?? []).map((item) => [item.minor, '0'])))
      setCountNotes('')
      setCountDiscrepancyReason('')
    }
  }

  async function saveReconciliationAdjustment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCompanyId || !selectedRegister || !adjustmentTarget || !adjustmentDateValid) return
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, registerId: selectedRegister.id,
      reconciliationId: adjustmentTarget.id, adjustmentDate,
      description: adjustmentDescription.trim(), reason: adjustmentReason.trim(),
    })
    const scope = `reconciliation-adjustment:${currentCompanyId}:${selectedRegister.id}:${adjustmentTarget.id}`
    const saved = await mutate('/api/kassenbuch/reconciliation-adjustments', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      reconciliationId: adjustmentTarget.id,
      adjustmentDate,
      description: adjustmentDescription,
      reason: adjustmentReason,
      idempotencyKey: getIdempotencyKey(scope, signature),
    }, scope)
    if (saved) {
      setAdjustmentTargetId('')
      setAdjustmentDate('')
      setAdjustmentDescription('')
      setAdjustmentReason('')
    }
  }

  async function closePeriod() {
    if (!currentCompanyId || !selectedRegister || !closureBounds || !closureDateValid) return false
    const keyScope = `period:${currentCompanyId}:${selectedRegister.id}:${periodType}:${closureBounds.start}`
    const signature = JSON.stringify({
      workspaceId: currentCompanyId, registerId: selectedRegister.id,
      periodType, ...closureBounds, reconciliationId: periodReconciliationId || null,
    })
    const saved = await mutate('/api/kassenbuch/periods', {
      workspaceId: currentCompanyId,
      registerId: selectedRegister.id,
      periodType,
      periodStart: closureBounds.start,
      periodEnd: closureBounds.end,
      reconciliationId: periodReconciliationId || null,
      idempotencyKey: getIdempotencyKey(keyScope, signature),
    }, keyScope)
    return Boolean(saved)
  }

  async function uploadReceipt(entryId: string, form: HTMLFormElement) {
    if (!currentCompanyId || !selectedRegister) return
    const formData = new FormData(form)
    const files = formData.getAll('files').filter((value): value is File => value instanceof File && value.size > 0)
    if (!files.length) return
    const metadata = {
      receiptDate: String(formData.get('receiptDate') ?? ''),
      externalReceiptNumber: String(formData.get('externalReceiptNumber') ?? '').trim(),
      receiptDescription: String(formData.get('receiptDescription') ?? '').trim(),
      supersedesReceiptId: String(formData.get('supersedesReceiptId') ?? ''),
      changeReason: String(formData.get('changeReason') ?? '').trim(),
    }
    if (Boolean(metadata.supersedesReceiptId) !== Boolean(metadata.changeReason)) {
      setError('receipt_replacement_reason_required')
      return
    }
    if (metadata.supersedesReceiptId && files.length > 1) {
      setError('receipt_replacement_one_file')
      return
    }
    setPending(true)
    setError('')
    setMessage('')
    let uploaded = 0
    let uploadError = ''
    try {
      for (const file of files) {
        const scope = `receipt:${currentCompanyId}:${selectedRegister.id}:${entryId}:${file.name}:${file.size}:${file.lastModified}`
        const signature = JSON.stringify({ ...metadata, name: file.name, size: file.size, type: file.type, lastModified: file.lastModified })
        const body = new FormData()
        body.set('workspaceId', currentCompanyId)
        body.set('registerId', selectedRegister.id)
        body.set('entryId', entryId)
        body.set('idempotencyKey', getIdempotencyKey(scope, signature))
        body.set('receiptDate', metadata.receiptDate)
        body.set('externalReceiptNumber', metadata.externalReceiptNumber)
        body.set('receiptDescription', metadata.receiptDescription)
        body.set('supersedesReceiptId', metadata.supersedesReceiptId)
        body.set('changeReason', metadata.changeReason)
        body.set('file', file)
        const response = await fetch('/api/kassenbuch/receipts', { method: 'POST', body })
        const result = await response.json().catch(() => ({}))
        if (!response.ok) {
          if (result?.error === 'cash_book_conflict') clearIdempotencyKey(scope)
          uploadError = typeof result?.error === 'string' ? result.error : 'receipt_upload_failed'
          break
        }
        uploaded += 1
      }
    } catch {
      uploadError = 'receipt_upload_failed'
    } finally {
      if (uploaded) await loadEntries(currentCompanyId, selectedRegister.id)
      if (uploadError) setError(uploadError)
      else if (uploaded) {
        setMessage('saved')
        form.reset()
      }
      setPending(false)
    }
  }

  function exportCsv() {
    if (!printModel || !selectedRegister) return
    const labels = {
      company: t('cashBook.csvCompany'), register: t('cashBook.csvRegister'), currency: t('cashBook.csvCurrency'),
      periodStart: t('cashBook.csvPeriodStart'), periodEnd: t('cashBook.csvPeriodEnd'),
      openingBalance: t('cashBook.csvOpening'), totalIncome: t('cashBook.csvIncome'),
      totalExpenses: t('cashBook.csvExpenses'), totalTransferIn: t('cashBook.csvTransferIn'),
      totalTransferOut: t('cashBook.csvTransferOut'), closingBalance: t('cashBook.csvClosing'),
      income: t('cashBook.csvIncome'), expenses: t('cashBook.csvExpenses'), date: t('cashBook.csvDate'),
      balance: t('cashBook.csvBalance'), text: t('cashBook.csvText'), receiptNumber: t('cashBook.csvReceiptNumber'),
      receiptReference: t('cashBook.csvReceiptReference'), postingReference: t('cashBook.internalPostingReference'),
      receiptDate: t('cashBook.receiptDate'), externalReceiptNumber: t('cashBook.externalReceiptNumber'),
      receiptDescription: t('cashBook.receiptDescription'), replacesReceipt: t('cashBook.replacesReceipt'),
      receiptChangeReason: t('cashBook.receiptChangeReason'), correctionReference: t('cashBook.csvCorrectionReference'),
      correctionReason: t('cashBook.csvCorrectionReason'), attachments: t('cashBook.csvAttachments'),
      postingTimestamp: t('cashBook.csvPostingTimestamp'), classification: t('cashBook.csvClassification'),
      registerIdentifier: t('cashBook.csvRegisterIdentifier'), transferReference: t('cashBook.csvTransferReference'),
      receiptStatus: t('cashBook.csvReceiptStatus'), receiptStatusPresent: t('cashBook.csvReceiptStatusPresent'),
      receiptStatusMissing: t('cashBook.csvReceiptStatusMissing'),
    }
    const options = workspaceCsvFormat === 'german' ? { delimiter: ';' as const, decimalSeparator: ',' as const } : undefined
    const csv = buildCashBookCsv(printModel, labels, options)
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `cash-book-${selectedRegister.id}-${fromDate}-${toDate}-ledger.csv`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  function buildExportModel(start: string, end: string) {
    if (!balance || !selectedRegister || !currentCompany || start > end) return null
    try {
      return buildCashBookPrintModel({ balance, workspaceName: currentCompany.name, registerName: selectedRegister.name,
        currency: selectedRegister.currency, periodStart: start, periodEnd: end,
        receiptAttachmentsByEntry, receiptDocumentsByEntry })
    } catch { return null }
  }

  function downloadCsvModel(model: NonNullable<typeof printModel>, suffix: string, receiptIndex = false) {
    if (!selectedRegister) return
    const labels = {
      company: t('cashBook.csvCompany'), register: t('cashBook.csvRegister'), currency: t('cashBook.csvCurrency'),
      periodStart: t('cashBook.csvPeriodStart'), periodEnd: t('cashBook.csvPeriodEnd'),
      openingBalance: t('cashBook.csvOpening'), totalIncome: t('cashBook.csvIncome'),
      totalExpenses: t('cashBook.csvExpenses'), totalTransferIn: t('cashBook.csvTransferIn'),
      totalTransferOut: t('cashBook.csvTransferOut'), closingBalance: t('cashBook.csvClosing'),
      income: t('cashBook.csvIncome'), expenses: t('cashBook.csvExpenses'), date: t('cashBook.csvDate'),
      balance: t('cashBook.csvBalance'), text: t('cashBook.csvText'), receiptNumber: t('cashBook.csvReceiptNumber'),
      receiptReference: t('cashBook.csvReceiptReference'), postingReference: t('cashBook.internalPostingReference'),
      receiptDate: t('cashBook.receiptDate'), externalReceiptNumber: t('cashBook.externalReceiptNumber'),
      receiptDescription: t('cashBook.receiptDescription'), replacesReceipt: t('cashBook.replacesReceipt'),
      receiptChangeReason: t('cashBook.receiptChangeReason'), correctionReference: t('cashBook.csvCorrectionReference'),
      correctionReason: t('cashBook.csvCorrectionReason'), attachments: t('cashBook.csvAttachments'),
      postingTimestamp: t('cashBook.csvPostingTimestamp'), classification: t('cashBook.csvClassification'),
      registerIdentifier: t('cashBook.csvRegisterIdentifier'), transferReference: t('cashBook.csvTransferReference'),
      receiptStatus: t('cashBook.csvReceiptStatus'), receiptStatusPresent: t('cashBook.csvReceiptStatusPresent'),
      receiptStatusMissing: t('cashBook.csvReceiptStatusMissing'),
    }
    const options = workspaceCsvFormat === 'german' ? { delimiter: ';' as const, decimalSeparator: ',' as const } : undefined
    const csv = receiptIndex ? buildCashBookReceiptIndexCsv(model, labels, options) : buildCashBookCsv(model, labels, options)
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `cash-book-${selectedRegister.id}-${model.periodStart}-${model.periodEnd}-${suffix}.csv`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  function exportWholeRegisterCsv() {
    if (!selectedRegister?.opening_date || !balance?.rows.length) return
    const model = buildExportModel(selectedRegister.opening_date, balance.rows.at(-1)?.entry.date ?? selectedRegister.opening_date)
    if (model) downloadCsvModel(model, 'complete-register')
  }

  function exportMonthCsv() {
    try {
      const range = getCashBookMonthRange(exportMonth)
      const model = buildExportModel(range.start, range.end)
      if (model) downloadCsvModel(model, 'monthly')
    } catch { return }
  }

  function exportAnnualCsv() {
    if (!annualRange) return
    const model = buildExportModel(annualRange.start, annualRange.end)
    if (model) downloadCsvModel(model, 'annual')
  }

  function exportReceiptIndexCsv() {
    if (printModel) downloadCsvModel(printModel, 'receipt-index', true)
  }

  const retry = () => currentCompanyId && selectedRegisterId
    ? void loadEntries(currentCompanyId, selectedRegisterId)
    : currentCompanyId ? void loadRegisters(currentCompanyId) : undefined

  return (
    <PageContainer>
      <PageHeader title={t('cashBook.moduleTitle')} description={t('cashBook.description')} />
      {currentCompanyId && <CashBookSettingsPanel
        workspaceId={currentCompanyId}
        registers={registers}
        onSettingsLoaded={handleSettingsLoaded}
      />}
      {(workspaceLoading || loading) && <p className="py-3 text-sm text-slate-600" role="status">{t('addons.loading')}</p>}
      {!workspaceLoading && !currentCompany && <p className="py-3 text-sm text-slate-600" role="status">{t('cashBook.noRegisterAccess')}</p>}
      {error && <div className="my-3 flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert"><span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{t(cashBookErrorKey(error))}</span>{error === 'load' && <Button variant="outline" onClick={retry}>{t('addons.retry')}</Button>}</div>}
      {message && <p className="my-3 text-sm text-emerald-700" role="status">{t(message === 'setup_complete' ? 'cashBook.setupComplete' : 'cashBook.saved')}</p>}
      {currentCompany && !enabled && !error && <p className="my-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" role="status">{t('cashBook.disabledReadOnly')}</p>}
      {currentCompany && enabled && !canOperate && !error && <p className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
        <span>{t('addons.entitlementSelection.restricted')}</span>
        <Link href="/app/addons" className="min-h-9 inline-flex items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-900">{t('addons.entitlementSelection.manage')}</Link>
      </p>}

      <section className="mb-8 border-b border-slate-200 pb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-950">{t('cashBook.registers')}</h2>
          {canOperate && currentCompany && <Button type="button" onClick={openCreateRegister}><Plus aria-hidden="true" />{t(registers.length === 0 ? 'cashBook.firstSetupAction' : 'cashBook.addRegister')}</Button>}
        </div>
        {registers.length === 0 && currentCompany && !loading && !error && (canOperate
          ? <div className="max-w-3xl border-l-2 border-slate-300 pl-4">
            <h3 className="text-sm font-semibold text-slate-950">{t('cashBook.firstSetupTitle')}</h3>
            <p className="mt-1 text-sm text-slate-600">{t('cashBook.firstSetupDescription')}</p>
            <p className="mt-2 text-sm text-slate-600">{t('cashBook.setupReceiptNumberNote')}</p>
          </div>
          : <p className="text-sm text-slate-600">{t('cashBook.emptyRegisters')}</p>)}
        {registers.length > 0 && <>
          <label className={`${labelClass} mb-4 max-w-xl`}>
            {t('cashBook.selectRegister')}
            <select className={inputClass} value={selectedRegisterId} onChange={(event) => setSelectedRegisterId(event.target.value)}>
              {registers.map((register) => <option key={register.id} value={register.id}>{register.name} · {register.currency} · {t(register.active ? 'cashBook.active' : 'cashBook.archived')}</option>)}
            </select>
          </label>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {registers.map((register) => {
              const isSelected = register.id === selectedRegisterId
              return <li key={register.id} className={`min-w-0 rounded-md border p-4 ${isSelected ? 'border-slate-500 bg-slate-50' : 'border-slate-200'}`}>
                <div className="flex items-start justify-between gap-3">
                  <button type="button" className="min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700" aria-pressed={isSelected} onClick={() => setSelectedRegisterId(register.id)}>
                    <span className="block break-words font-semibold text-slate-950">{register.name}</span>
                    <span className="mt-1 block text-xs text-slate-600">{register.currency} · {t(register.active ? 'cashBook.active' : 'cashBook.archived')}</span>
                  </button>
                  {canOperate && <Button type="button" variant="outline" size="sm" onClick={() => openEditRegister(register)} aria-label={`${t('cashBook.editRegister')}: ${register.name}`}><Pencil aria-hidden="true" />{t('cashBook.editRegister')}</Button>}
                </div>
                {register.description && <p className="mt-2 break-words text-sm text-slate-600">{register.description}</p>}
                <dl className="mt-3 grid gap-1 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('cashBook.currentBalance')}</dt><dd className="whitespace-nowrap font-medium text-slate-950">{register.has_entries ? formatCashBookAmount(register.closing_balance_minor, register.currency, intlLocale) : t('cashBook.noOpeningBalance')}</dd></div>
                  {register.opening_date && <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('cashBook.openingDate')}</dt><dd className="whitespace-nowrap text-slate-800">{formatDate(register.opening_date, intlLocale)}</dd></div>}
                  {register.closed_through_date && <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('cashBook.closedThrough')}</dt><dd className="whitespace-nowrap text-slate-800">{formatDate(register.closed_through_date, intlLocale)}</dd></div>}
                </dl>
                {canOperate && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => register.active ? setArchiveTarget(register) : void toggleRegister(register)} disabled={pending}>
                  <Archive aria-hidden="true" />{t(register.active ? 'cashBook.archiveRegister' : 'cashBook.reactivateRegister')}
                </Button>}
              </li>
            })}
          </ul>
        </>}
      </section>

      {selectedRegister && balance && (
        <>
          {canPost && <form id="cash-book-posting" onSubmit={postEntry} className="mb-8 grid gap-3 border-b border-slate-200 pb-6 sm:grid-cols-2 lg:grid-cols-4">
            <h2 className="text-base font-semibold text-slate-950 sm:col-span-2 lg:col-span-4">{t(needsOpeningBalance ? 'cashBook.openingSetupTitle' : 'cashBook.newEntry')}</h2>
            {needsOpeningBalance
              ? <div className="space-y-1 text-sm text-slate-600 sm:col-span-2 lg:col-span-4"><p>{t('cashBook.openingRequired')}</p><p>{t('cashBook.openingSetupDescription')}</p></div>
              : <fieldset className="grid content-start gap-1.5">
                <legend className="text-sm font-medium text-slate-700">{t('cashBook.kind')}</legend>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant={kind === 'income' ? 'default' : 'outline'} aria-pressed={kind === 'income'} onClick={() => setKind('income')}>{t('cashBook.incomeKind')}</Button>
                  <Button type="button" size="sm" variant={kind === 'expense' ? 'default' : 'outline'} aria-pressed={kind === 'expense'} onClick={() => setKind('expense')}>{t('cashBook.expenseKind')}</Button>
                </div>
              </fieldset>}
            <label className={labelClass}>{t(needsOpeningBalance ? 'cashBook.openingDate' : 'kassenbuch.date')}<input className={inputClass} type="date" value={entryDate} min={needsOpeningBalance ? undefined : nextDate(selectedRegister.closed_through_date) ?? selectedRegister.opening_date ?? undefined} onChange={(event) => setEntryDate(event.target.value)} required /></label>
            <label className={labelClass}>{t(needsOpeningBalance ? 'cashBook.openingBalance' : 'cashBook.amount')} ({selectedRegister.currency})<input className={inputClass} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
            <label className={labelClass}>{t('cashBook.receiptNumber')}<input className={inputClass} value={receiptNumber} placeholder={formatCashBookReceiptNumberExample(workspaceSettings.receiptNumberPrefix, Number(localDate().slice(0, 4)), workspaceSettings.receiptNumberWidth)} onChange={(event) => setReceiptNumber(event.target.value)} maxLength={120} /></label>
            <label className={labelClass}>{t('cashBook.receiptReference')}<input className={inputClass} value={receiptReference} onChange={(event) => setReceiptReference(event.target.value)} maxLength={500} /></label>
            <label className={`${labelClass} sm:col-span-2 lg:col-span-3`}>{t('cashBook.entryDescription')}<input className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} required /></label>
            {needsOpeningBalance && <label className="flex min-h-10 items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={openingConfirmed} onChange={(event) => setOpeningConfirmed(event.target.checked)} />{t('cashBook.openingConfirmed')}</label>}
            {invalidEntryDate && <p className="text-sm text-rose-700 sm:col-span-2 lg:col-span-4" role="alert">{t(selectedRegister.closed_through_date && entryDate <= selectedRegister.closed_through_date ? 'cashBook.periodClosed' : 'cashBook.invalidDate')}</p>}
            <Button type="submit" disabled={pending || invalidEntryDate || (needsOpeningBalance && !openingConfirmed)}>{t('cashBook.saveEntry')}</Button>
          </form>}

          {transfersAvailable && canPost && selectedRegister.has_entries && <form onSubmit={postTransfer} className="mb-8 grid gap-3 border-b border-slate-200 pb-6 sm:grid-cols-2 lg:grid-cols-4">
            <h2 className="text-base font-semibold text-slate-950 sm:col-span-2 lg:col-span-4">{t(transferTarget ? 'cashBook.reverseTransfer' : 'cashBook.transferTitle')}</h2>
            <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-4">
              {t('cashBook.transferSource')}: {transferTarget ? registers.find((register) => register.id === transferTarget.destination_register_id)?.name : selectedRegister.name} · {selectedRegister.currency}
            </p>
            <label className={labelClass}>{t('cashBook.transferDestination')}<select className={inputClass} value={transferTarget ? transferTarget.source_register_id : transferDestinationId} onChange={(event) => setTransferDestinationId(event.target.value)} disabled={Boolean(transferTarget)} required>
              <option value="">{t('cashBook.selectRegister')}</option>
              {(transferTarget ? registers.filter((register) => register.id === transferTarget.source_register_id) : transferDestinations).map((register) => <option key={register.id} value={register.id}>{register.name} · {register.currency}</option>)}
            </select></label>
            <label className={labelClass}>{t('cashBook.transferDate')}<input className={inputClass} type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} min={nextDate(selectedRegister.closed_through_date) ?? selectedRegister.opening_date ?? undefined} required /></label>
            <label className={labelClass}>{t('cashBook.transferAmount')} ({selectedRegister.currency})<input className={inputClass} inputMode="decimal" value={transferAmount} onChange={(event) => setTransferAmount(event.target.value)} required /></label>
            <label className={`${labelClass} sm:col-span-2`}>{t('cashBook.transferDescription')}<input className={inputClass} value={transferDescription} onChange={(event) => setTransferDescription(event.target.value)} maxLength={2000} required /></label>
            <label className={`${labelClass} sm:col-span-2`}>{t('cashBook.transferReceiptReference')}<input className={inputClass} value={transferReceiptReference} onChange={(event) => setTransferReceiptReference(event.target.value)} maxLength={500} required /></label>
            {transferTarget && <label className={`${labelClass} sm:col-span-2 lg:col-span-4`}>{t('cashBook.correctionReason')}<input className={inputClass} value={transferCorrectionReason} onChange={(event) => setTransferCorrectionReason(event.target.value)} maxLength={2000} required /></label>}
            {!transferTarget && transferDestinations.length === 0 && <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-4">{t('cashBook.transferNoRegisters')}</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={pending || !transferDate || !transferReceiptReference.trim() || (!transferTarget && (!transferDestinations.length || !transferDestinationId)) || (Boolean(transferTarget) && !transferCorrectionReason.trim())}>{t(transferTarget ? 'cashBook.reverseTransfer' : 'cashBook.postTransfer')}</Button>
              {transferTarget && <Button type="button" variant="outline" disabled={pending} onClick={() => setTransferTarget(null)}>{t('common.cancel')}</Button>}
            </div>
          </form>}
          {selectedRegister.has_entries && !transfersAvailable && <p className="mb-5 text-sm text-slate-600" role="status">{t('cashBook.transferMigrationRequired')}</p>}

          <section className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className={labelClass}>{t('cashBook.from')}<input className={inputClass} type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
            <label className={labelClass}>{t('cashBook.to')}<input className={inputClass} type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
            <div role="group" aria-label={t('cashBook.periodPresets')} className="flex flex-wrap items-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => applyDatePreset('today')}>{t('cashBook.presetToday')}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => applyDatePreset('current_month')}>{t('cashBook.presetCurrentMonth')}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => applyDatePreset('previous_month')}>{t('cashBook.presetPreviousMonth')}</Button>
            </div>
            <label className={labelClass}>{t('cashBook.search')}<input className={inputClass} type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} /></label>
            <label className={labelClass}>{t('cashBook.sort')}<select className={inputClass} value={sortOrder} onChange={(event) => setSortOrder(event.target.value as typeof sortOrder)}>
              <option value="date_asc">{t('cashBook.sortDateOldest')}</option><option value="date_desc">{t('cashBook.sortDateNewest')}</option>
              <option value="amount_asc">{t('cashBook.sortAmountAsc')}</option><option value="amount_desc">{t('cashBook.sortAmountDesc')}</option>
              <option value="title_asc">{t('cashBook.sortTitleAsc')}</option><option value="title_desc">{t('cashBook.sortTitleDesc')}</option>
            </select></label>
            <label className={labelClass}>{t('cashBook.pageSize')}<select className={inputClass} value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
              {[10, 25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
            </select></label>
          </section>
          {selectedRegister && balance && <section id="cash-book-report-actions" className="mb-7 grid gap-3 border-b border-slate-200 pb-6" aria-labelledby="cash-book-export-title">
            <header><h2 id="cash-book-export-title" className="text-base font-semibold text-slate-950">{t('cashBook.exportCenterTitle')}</h2><p className="mt-1 text-sm text-slate-600">{selectedRegister.name} · {selectedRegister.currency} · {formatDate(fromDate, intlLocale)} – {formatDate(toDate, intlLocale)}</p></header>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className={labelClass}>{t('cashBook.csvFormat')}<select className={inputClass} value={workspaceCsvFormat} onChange={(event) => setCsvFormat(event.target.value as typeof csvFormat)}>
                <option value="standard">{t('cashBook.csvFormatStandard')}</option><option value="german">{t('cashBook.csvFormatGerman')}</option>
              </select></label>
              <label className={labelClass}>{t('cashBook.exportCurrentMonth')}<input className={inputClass} type="month" min={selectedRegister.opening_date?.slice(0, 7)} max={localDate().slice(0, 7)} value={exportMonth} onChange={(event) => setExportMonth(event.target.value)} /></label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => printModel && window.print()} disabled={!periodValid || !printModel}><Printer aria-hidden="true" />{t('cashBook.print')}</Button>
              <Button type="button" variant="outline" onClick={exportCsv} disabled={!periodValid || !printModel}><Download aria-hidden="true" />{t('cashBook.exportCsv')}</Button>
              <Button type="button" variant="outline" onClick={exportWholeRegisterCsv} disabled={!selectedRegister.opening_date || !balance.rows.length}><Download aria-hidden="true" />{t('cashBook.exportWholeRegister')}</Button>
              <Button type="button" variant="outline" onClick={exportMonthCsv} disabled={!/^\d{4}-\d{2}$/.test(exportMonth)}><Download aria-hidden="true" />{t('cashBook.exportCurrentMonth')}</Button>
              <Button type="button" variant="outline" onClick={exportAnnualCsv} disabled={!annualRange}><Download aria-hidden="true" />{t('cashBook.exportReportingYear')}</Button>
              <Button type="button" variant="outline" onClick={exportReceiptIndexCsv} disabled={!periodValid || !printModel}><Download aria-hidden="true" />{t('cashBook.exportReceiptIndex')}</Button>
            </div>
            <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label={t('cashBook.exportCenterTitle')}>
              <Link href="#cash-book-reconciliation-history" className="min-h-9 inline-flex items-center font-medium text-slate-800 underline underline-offset-2">{t('cashBook.countHistory')}</Link>
              <Link href="#cash-book-period-closing-history" className="min-h-9 inline-flex items-center font-medium text-slate-800 underline underline-offset-2">{t('cashBook.closingHistory')}</Link>
            </nav>
          </section>}
          {!periodValid && <p className="mb-3 text-sm text-rose-700" role="alert">{t('cashBook.periodInvalid')}</p>}
          {overview && <section className="mb-7 grid gap-4 border-b border-slate-200 pb-6" aria-labelledby="cash-book-overview-title">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 id="cash-book-overview-title" className="text-base font-semibold text-slate-950">{t('cashBook.overviewTitle')} · {selectedRegister.name} · {selectedRegister.currency}</h2><p className="mt-1 text-sm text-slate-600">{formatDate(fromDate, intlLocale)} – {formatDate(toDate, intlLocale)}</p></div>
              <div className="flex flex-wrap gap-2">
                {canPost && <Link href="#cash-book-posting" className="inline-flex min-h-10 items-center rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-800">{t('cashBook.overviewGoPosting')}</Link>}
                <Link href="#cash-book-report-actions" className="inline-flex min-h-10 items-center rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-800">{t('cashBook.overviewGoReports')}</Link>
              </div>
            </header>
            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.currentBalance')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(overview.currentBalanceMinor, selectedRegister.currency, intlLocale)}</dd></div>
              {registerOpeningBalance !== undefined && <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.openingBalance')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(registerOpeningBalance, selectedRegister.currency, intlLocale)}</dd></div>}
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.periodOpening')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(periodBalance?.openingBalanceMinor ?? overview.openingBalanceMinor, selectedRegister.currency, intlLocale)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.periodClosing')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(periodBalance?.closingBalanceMinor ?? overview.closingBalanceMinor, selectedRegister.currency, intlLocale)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.overviewInflows')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(overview.inflowTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.overviewOutflows')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(overview.outflowTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.periodTransferIn')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(overview.transferInTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.periodTransferOut')}</dt><dd className="mt-1 whitespace-nowrap text-lg font-semibold text-slate-950">{formatCashBookAmount(overview.transferOutTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3"><dt className="text-sm text-slate-600">{t('cashBook.overviewTransactions')}</dt><dd className="mt-1 text-lg font-semibold text-slate-950">{new Intl.NumberFormat(intlLocale).format(overview.transactionCount)}</dd></div>
              <div className="min-w-0 rounded-md border border-slate-200 p-3 sm:col-span-2"><dt className="text-sm text-slate-600">{t('cashBook.overviewMissingReceipts')}</dt><dd className="mt-1 text-lg font-semibold text-slate-950">{new Intl.NumberFormat(intlLocale).format(missingReceiptCount)}</dd><p className="mt-1 text-xs text-slate-600">{t('cashBook.overviewMissingReceiptsHint')}</p></div>
            </dl>
            <section className="grid gap-2 rounded-md border border-slate-200 p-3" aria-label={t('cashBook.overviewBalanceHistory')}>
              <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.overviewBalanceHistory')}</h3>
              <svg className="h-44 w-full overflow-visible" viewBox="0 0 640 144" role="img" aria-label={`${t('cashBook.overviewBalanceHistory')}: ${formatDate(fromDate, intlLocale)} – ${formatDate(toDate, intlLocale)}`}>
                <title>{t('cashBook.overviewBalanceHistory')}</title>
                {[28, 76, 124].map((y) => <line key={y} x1="32" y1={y} x2="608" y2={y} stroke="#e2e8f0" strokeWidth="1" />)}
                <polyline points={cashBookChartPolyline(overview.balanceHistory.map((point) => point.balanceMinor))} fill="none" stroke="#047857" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
              <div className="flex justify-between gap-3 text-xs text-slate-600"><span>{formatDate(fromDate, intlLocale)}</span><span>{formatDate(toDate, intlLocale)}</span></div>
            </section>
            <div className="grid gap-3 lg:grid-cols-3">
              <article className="min-w-0 rounded-md border border-slate-200 p-3" id="cash-book-reconciliation-overview">
                <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.overviewLatestReconciliation')}</h3>
                {latestReconciliation
                  ? <p className="mt-2 text-sm text-slate-700">{formatDate(latestReconciliation.count_date, intlLocale)} · {formatPostedAt(latestReconciliation.counted_at, intlLocale)} · {t(latestReconciliation.discrepancy_minor === '0' ? 'cashBook.reconciliationMatched' : 'cashBook.reconciliationDifference')} · {formatCashBookAmount(latestReconciliation.discrepancy_minor, selectedRegister.currency, intlLocale)}</p>
                  : <p className="mt-2 text-sm text-slate-600">{t('cashBook.overviewNoReconciliation')}</p>}
                {latestReconciliation && <Link href="#cash-book-reconciliation-history" className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-slate-800 underline underline-offset-2">{t('cashBook.countHistory')}</Link>}
              </article>
              <article className="min-w-0 rounded-md border border-slate-200 p-3" id="cash-book-period-closing-overview">
                <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.overviewLatestClosing')}</h3>
                {latestPeriodClosure
                  ? <p className="mt-2 break-words text-sm text-slate-700">{t(latestPeriodClosure.period_type === 'daily' ? 'cashBook.dailyClose' : 'cashBook.monthlyClose')} · {formatDate(latestPeriodClosure.period_start, intlLocale)} – {formatDate(latestPeriodClosure.period_end, intlLocale)} · {formatPostedAt(latestPeriodClosure.closed_at, intlLocale)} · {formatCashBookAmount(latestPeriodClosure.closing_balance_minor, selectedRegister.currency, intlLocale)}</p>
                  : <p className="mt-2 text-sm text-slate-600">{t('cashBook.overviewNoClosing')}</p>}
                {latestPeriodClosure && <Link href="#cash-book-period-closing-history" className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-slate-800 underline underline-offset-2">{t('cashBook.closingHistory')}</Link>}
              </article>
              <article className="min-w-0 rounded-md border border-slate-200 p-3" id="cash-book-discrepancy-overview">
                <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.overviewUnresolvedDiscrepancies')}</h3>
                {unresolvedReconciliations.length
                  ? <ul className="mt-2 space-y-1 text-sm text-amber-900">{unresolvedReconciliations.map((item) => <li key={item.id} className="break-words">{formatDate(item.count_date, intlLocale)} · {formatCashBookAmount(item.discrepancy_minor, selectedRegister.currency, intlLocale)} · {item.discrepancy_reason}</li>)}</ul>
                  : <p className="mt-2 text-sm text-slate-600">{t('cashBook.overviewNoDiscrepancies')}</p>}
                {unresolvedReconciliations.length > 0 && <Link href="#cash-book-reconciliation-history" className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-slate-800 underline underline-offset-2">{t('cashBook.countHistory')}</Link>}
              </article>
            </div>
          </section>}
          {balance && selectedRegister?.opening_date && <section className="mb-7 grid gap-3 border-b border-slate-200 pb-5">
            <div><h2 className="text-base font-semibold text-slate-950">{t('cashBook.annualSummary')}</h2><p className="mt-1 text-sm text-slate-600">{t('cashBook.annualSummaryDescription')}</p></div>
            <div className="grid gap-3 sm:grid-cols-[minmax(12rem,20rem)_auto] sm:items-end">
              <label className={labelClass}>{t('cashBook.fiscalPeriodStart')}<input className={inputClass} type="date" min={selectedRegister.opening_date} max={localDate()} value={annualPeriodStart} onChange={(event) => setAnnualPeriodStart(event.target.value)} required /></label>
              {annualRange && <p className="pb-2 text-sm text-slate-700">{formatDate(annualRange.start, intlLocale)} – {formatDate(annualRange.end, intlLocale)}</p>}
            </div>
            {annualSummary && <>
              <dl className="grid gap-3 rounded-md border border-slate-200 p-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-600">{t('cashBook.periodOpening')}</dt><dd className="whitespace-nowrap font-medium">{formatCashBookAmount(annualSummary.openingBalanceMinor, selectedRegister.currency, intlLocale)}</dd></div>
                <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-600">{t('cashBook.periodIncome')}</dt><dd className="whitespace-nowrap font-medium">{formatCashBookAmount(annualSummary.incomeTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
                <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-600">{t('cashBook.periodExpenses')}</dt><dd className="whitespace-nowrap font-medium">{formatCashBookAmount(annualSummary.expenseTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
                <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-600">{t('cashBook.periodTransferIn')}</dt><dd className="whitespace-nowrap font-medium">{formatCashBookAmount(annualSummary.transferInTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
                <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-600">{t('cashBook.periodTransferOut')}</dt><dd className="whitespace-nowrap font-medium">{formatCashBookAmount(annualSummary.transferOutTotalMinor, selectedRegister.currency, intlLocale)}</dd></div>
                <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-600">{t('cashBook.periodClosing')}</dt><dd className="whitespace-nowrap font-medium">{formatCashBookAmount(annualSummary.closingBalanceMinor, selectedRegister.currency, intlLocale)}</dd></div>
                <div className="sm:col-span-2 lg:col-span-3"><dt className="text-slate-600">{t('cashBook.reconciliationReferences')}</dt><dd className="mt-1 break-all">{periodClosures.filter((item) => item.period_end >= annualSummary!.periodStart && item.period_end <= annualSummary!.periodEnd && item.reconciliation_id).map((item) => item.reconciliation_id).join(', ') || t('cashBook.notReconciled')}</dd></div>
              </dl>
              <p className="text-xs text-slate-600">{t('cashBook.annualSummaryNotStatutory')}</p>
              <Button type="button" variant="outline" className="w-fit" onClick={() => { setPrintReconciliationId(''); setPrintPeriodClosureId(''); setPrintAnnualSummary(true) }}><Printer aria-hidden="true" />{t('cashBook.printAnnualSummary')}</Button>
            </>}
          </section>}
          {controlsAvailable && <section className="mb-7 grid gap-5 border-y border-slate-200 py-5">
            {canOperate && selectedRegister.active && <form onSubmit={saveCashCount} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2 lg:col-span-4">
                <h2 className="text-base font-semibold text-slate-950">{t('cashBook.countTitle')}</h2>
                <p className="mt-1 text-sm text-slate-600">{t('cashBook.countNoAdjustment')}</p>
              </div>
              <label className={labelClass}>{t('cashBook.countDate')}<input className={inputClass} type="date" value={countDate} min={selectedRegister.opening_date ?? undefined} max={localDate()} onChange={(event) => setCountDate(event.target.value)} required /></label>
              <label className={labelClass}>{t('cashBook.expectedAmount')}<output className={`${inputClass} flex items-center bg-slate-50`}>{countExpectedMinor === null ? '—' : formatCashBookAmount(countExpectedMinor, selectedRegister.currency, intlLocale)}</output></label>
              {denominationCountingAvailable && denominationConfig && <label className={`${labelClass} flex min-h-10 items-center gap-2`}>
                <input type="checkbox" checked={countByDenominations} onChange={(event) => setCountByDenominations(event.target.checked)} className="h-4 w-4" />
                <span>{t('cashBook.countByDenominations')}</span>
              </label>}
              {countByDenominations ? (
                <div className="grid gap-3 sm:col-span-2 lg:col-span-4" aria-label={t('cashBook.countByDenominations')}>
                  {(['banknote', 'coin'] as const).map((kind) => {
                    const rows = denominationConfig?.filter((item) => item.kind === kind) ?? []
                    return <section key={kind} className="grid gap-2 rounded-md border border-slate-200 p-3">
                      <h3 className="text-sm font-semibold">{t(kind === 'banknote' ? 'cashBook.banknotes' : 'cashBook.coins')}</h3>
                      {rows.map((denomination) => {
                        const subtotal = denominationCount?.snapshot.denominations.find((line) => line.denominationMinor === denomination.minor)?.subtotalMinor ?? '0'
                        return <div key={denomination.minor} className="grid grid-cols-[minmax(5rem,1fr)_minmax(5rem,0.7fr)_minmax(7rem,1fr)] items-center gap-2 text-sm">
                          <span className="font-medium">{formatCashBookAmount(denomination.minor, selectedRegister.currency, intlLocale)}</span>
                          <label className="grid gap-1"><span className="text-xs text-slate-600">{t('cashBook.quantity')}</span><input aria-label={`${t('cashBook.quantity')} ${formatCashBookAmount(denomination.minor, selectedRegister.currency, intlLocale)}`} className={inputClass} type="number" min="0" step="1" inputMode="numeric" value={denominationQuantities[denomination.minor] ?? '0'} onChange={(event) => setDenominationQuantities((current) => ({ ...current, [denomination.minor]: event.target.value }))} /></label>
                          <span className="text-right"><span className="block text-xs text-slate-600">{t('cashBook.subtotal')}</span><output>{formatCashBookAmount(subtotal, selectedRegister.currency, intlLocale)}</output></span>
                        </div>
                      })}
                    </section>
                  })}
                  <label className={labelClass}>{t('cashBook.countedAmount')} ({selectedRegister.currency})<output className={`${inputClass} flex items-center bg-slate-50`}>{countAmountMinor === null ? '—' : formatCashBookAmount(countAmountMinor, selectedRegister.currency, intlLocale)}</output></label>
                </div>
              ) : (
                <label className={labelClass}>{t('cashBook.countedAmount')} ({selectedRegister.currency})<input className={inputClass} inputMode="decimal" value={countedAmount} onChange={(event) => setCountedAmount(event.target.value)} required /></label>
              )}
              <label className={labelClass}>{t('cashBook.discrepancy')}<output className={`${inputClass} flex items-center bg-slate-50`}>{countDifference === null ? '—' : formatCashBookAmount(countDifference, selectedRegister.currency, intlLocale)}</output></label>
              <label className={`${labelClass} sm:col-span-2`}>{t('cashBook.discrepancyReason')}<input className={inputClass} value={countDiscrepancyReason} onChange={(event) => setCountDiscrepancyReason(event.target.value)} maxLength={2000} required={countDifference !== null && countDifference !== '0'} /></label>
              <label className={`${labelClass} sm:col-span-2`}>{t('cashBook.countNotes')}<input className={inputClass} value={countNotes} onChange={(event) => setCountNotes(event.target.value)} maxLength={2000} /></label>
              {countDifference !== null && countDifference !== '0' && !countDiscrepancyReason.trim() && <p className="text-sm text-rose-700 sm:col-span-2 lg:col-span-4" role="alert">{t('cashBook.countReasonRequired')}</p>}
              {countByDenominations && countAmountMinor === null && <p className="text-sm text-rose-700 sm:col-span-2 lg:col-span-4" role="alert">{t('cashBook.invalidDenominationQuantity')}</p>}
              <Button type="submit" disabled={pending || !countDateValid || countAmountMinor === null || (countDifference !== null && countDifference !== '0' && !countDiscrepancyReason.trim())}>{t('cashBook.saveCount')}</Button>
            </form>}

            <div id="cash-book-reconciliation-history" className="grid gap-2 scroll-mt-24">
              <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.countHistory')}</h3>
              {reconciliations.length === 0 && <p className="text-sm text-slate-600">{t('cashBook.noCounts')}</p>}
              {reconciliations.map((item) => {
                const adjustment = reconciliationAdjustments.find((row) => row.reconciliation_id === item.id)
                return <article key={item.id} className="grid gap-2 rounded-md border border-slate-200 p-3 text-sm">
                <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
                  <p><span className="text-slate-600">{t('cashBook.countDate')}: </span>{formatDate(item.count_date, intlLocale)}</p>
                  <p><span className="text-slate-600">{t('cashBook.expectedAmount')}: </span>{formatCashBookAmount(item.expected_balance_minor, selectedRegister.currency, intlLocale)}</p>
                  <p><span className="text-slate-600">{t('cashBook.countedAmount')}: </span>{formatCashBookAmount(item.counted_balance_minor, selectedRegister.currency, intlLocale)}</p>
                  <p><span className="text-slate-600">{t('cashBook.discrepancy')}: </span>{formatCashBookAmount(item.discrepancy_minor, selectedRegister.currency, intlLocale)}</p>
                  <p><span className="text-slate-600">{t('cashBook.countTimestamp')}: </span>{formatPostedAt(item.counted_at, intlLocale)}</p>
                  <p className="break-all"><span className="text-slate-600">{t('cashBook.responsibleUser')}: </span>{item.created_by}</p>
                  {item.discrepancy_reason && <p className="sm:col-span-2 lg:col-span-4"><span className="text-slate-600">{t('cashBook.discrepancyReason')}: </span>{item.discrepancy_reason}</p>}
                  {item.notes && <p className="sm:col-span-2 lg:col-span-4"><span className="text-slate-600">{t('cashBook.countNotes')}: </span>{item.notes}</p>}
                  {item.denomination_snapshot && <div className="sm:col-span-2 lg:col-span-4">
                    <p className="text-slate-600">{t('cashBook.denominationSnapshot')}</p>
                    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {item.denomination_snapshot.denominations.map((line) => <li key={line.denominationMinor}>
                        {formatCashBookAmount(line.denominationMinor, item.denomination_snapshot?.currency ?? selectedRegister.currency, intlLocale)} × {line.quantity} = {formatCashBookAmount(line.subtotalMinor, item.denomination_snapshot?.currency ?? selectedRegister.currency, intlLocale)}
                      </li>)}
                    </ul>
                  </div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setPrintReconciliationId(item.id)}><Printer aria-hidden="true" />{t('cashBook.printCount')}</Button>
                  {adjustment && <span className="self-center text-sm text-slate-700">{t('cashBook.adjustmentPosted')}: {formatCashBookAmount(adjustment.amount_minor, selectedRegister.currency, intlLocale)} · {adjustment.ledger_entry_id}</span>}
                  {!adjustment && item.discrepancy_minor !== '0' && canOperate && selectedRegister.active && <Button type="button" variant="outline" size="sm" onClick={() => {
                    setAdjustmentTargetId(item.id)
                    setAdjustmentDate('')
                    setAdjustmentDescription('')
                    setAdjustmentReason('')
                  }}>{t('cashBook.postReconciliationAdjustment')} · {t(BigInt(item.discrepancy_minor) > BigInt(0) ? 'cashBook.incomeKind' : 'cashBook.expenseKind')} {formatCashBookAmount(absoluteMinor(item.discrepancy_minor), selectedRegister.currency, intlLocale)}</Button>}
                </div>
                {adjustmentTargetId === item.id && !adjustment && <form onSubmit={saveReconciliationAdjustment} className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                  <p className="text-sm text-slate-700 sm:col-span-2 lg:col-span-4">{t('cashBook.countNoAdjustment')} {t(BigInt(item.discrepancy_minor) > BigInt(0) ? 'cashBook.incomeKind' : 'cashBook.expenseKind')}: {formatCashBookAmount(absoluteMinor(item.discrepancy_minor), selectedRegister.currency, intlLocale)}</p>
                  <label className={labelClass}>{t('cashBook.adjustmentDate')}<input className={inputClass} type="date" min={latestRequiredDate(item.count_date, selectedRegister.opening_date, nextDate(selectedRegister.closed_through_date))} max={localDate()} value={adjustmentDate} onChange={(event) => setAdjustmentDate(event.target.value)} required /></label>
                  <label className={`${labelClass} sm:col-span-2`}>{t('cashBook.adjustmentDescription')}<input className={inputClass} value={adjustmentDescription} onChange={(event) => setAdjustmentDescription(event.target.value)} maxLength={2000} required /></label>
                  <label className={`${labelClass} sm:col-span-2`}>{t('cashBook.adjustmentReason')}<input className={inputClass} value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value)} maxLength={2000} required /></label>
                  <Button type="submit" disabled={pending || !adjustmentDateValid}>{t('cashBook.postReconciliationAdjustment')}</Button>
                  <Button type="button" variant="outline" onClick={() => setAdjustmentTargetId('')}>{t('common.cancel')}</Button>
                </form>}
              </article>})}
            </div>

            {canOperate && selectedRegister.active && <form className="grid gap-3 border-t border-slate-200 pt-5 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => { event.preventDefault(); setConfirmClosePeriod(true) }}>
              <div className="sm:col-span-2 lg:col-span-4"><h2 className="text-base font-semibold text-slate-950">{t('cashBook.closingHistory')}</h2></div>
              <label className={labelClass}>{t('cashBook.kind')}<select className={inputClass} value={periodType} onChange={(event) => { setPeriodType(event.target.value as 'daily' | 'monthly'); setPeriodValue(''); setPeriodReconciliationId('') }}><option value="daily">{t('cashBook.dailyClose')}</option><option value="monthly">{t('cashBook.monthlyClose')}</option></select></label>
              <label className={labelClass}>{periodType === 'daily' ? t('cashBook.periodEnd') : t('cashBook.monthlyClose')}<input className={inputClass} type={periodType === 'daily' ? 'date' : 'month'} value={periodValue} max={periodType === 'daily' ? localDate() : localMonth()} onChange={(event) => { setPeriodValue(event.target.value); setPeriodReconciliationId('') }} required /></label>
              {closureBounds && <>
                <label className={labelClass}>{t('cashBook.periodStart')}<output className={`${inputClass} flex items-center bg-slate-50`}>{formatDate(closureBounds.start, intlLocale)}</output></label>
                <label className={labelClass}>{t('cashBook.periodEnd')}<output className={`${inputClass} flex items-center bg-slate-50`}>{formatDate(closureBounds.end, intlLocale)}</output></label>
              </>}
              <label className={`${labelClass} sm:col-span-2`}>
                {t('cashBook.attachCount')}
                <select className={inputClass} value={periodReconciliationId} onChange={(event) => setPeriodReconciliationId(event.target.value)}>
                  <option value="">{t('cashBook.notReconciled')}</option>
                  {matchingReconciliations.map((item) => <option key={item.id} value={item.id}>{formatPostedAt(item.counted_at, intlLocale)} · {formatCashBookAmount(item.discrepancy_minor, selectedRegister.currency, intlLocale)}</option>)}
                </select>
              </label>
              <Button type="submit" variant="outline" disabled={pending || !closureDateValid || periodClosures.some((item) => item.period_type === periodType && item.period_start === closureBounds?.start)}>{t('cashBook.confirmClosePeriod')}</Button>
              {selectedRegister.closed_through_date && <p className="text-sm text-slate-600">{t('cashBook.closedThrough')}: {formatDate(selectedRegister.closed_through_date, intlLocale)}</p>}
            </form>}

            <div id="cash-book-period-closing-history" className="grid gap-2 scroll-mt-24">
              <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.closingHistory')}</h3>
              {periodClosures.length === 0 && <p className="text-sm text-slate-600">{t('cashBook.noClosings')}</p>}
              {periodClosures.map((item) => <article key={item.id} className="grid gap-2 rounded-md border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2"><strong>{t(item.period_type === 'daily' ? 'cashBook.dailyClose' : 'cashBook.monthlyClose')}: {formatDate(item.period_start, intlLocale)}{item.period_end !== item.period_start ? ` – ${formatDate(item.period_end, intlLocale)}` : ''}</strong><span>{t('cashBook.closedAt')}: {formatPostedAt(item.closed_at, intlLocale)}</span></div>
                <dl className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
                  <div><dt className="text-slate-600">{t('cashBook.periodOpening')}</dt><dd className="font-medium">{formatCashBookAmount(item.opening_balance_minor, selectedRegister.currency, intlLocale)}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.periodIncome')}</dt><dd className="font-medium">{formatCashBookAmount(item.income_total_minor, selectedRegister.currency, intlLocale)}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.periodExpenses')}</dt><dd className="font-medium">{formatCashBookAmount(item.expense_total_minor, selectedRegister.currency, intlLocale)}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.periodTransferIn')}</dt><dd className="font-medium">{formatCashBookAmount(item.transfer_in_total_minor, selectedRegister.currency, intlLocale)}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.periodTransferOut')}</dt><dd className="font-medium">{formatCashBookAmount(item.transfer_out_total_minor, selectedRegister.currency, intlLocale)}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.periodClosing')}</dt><dd className="font-medium">{formatCashBookAmount(item.closing_balance_minor, selectedRegister.currency, intlLocale)}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.reconciliationStatus')}</dt><dd>{t(item.reconciliation_status === 'matched' ? 'cashBook.reconciliationMatched' : item.reconciliation_status === 'discrepancy' ? 'cashBook.reconciliationDifference' : 'cashBook.notReconciled')}</dd></div>
                  <div><dt className="text-slate-600">{t('cashBook.responsibleUser')}</dt><dd className="break-all">{item.closed_by}</dd></div>
                </dl>
                <div><Button type="button" variant="outline" size="sm" onClick={() => setPrintPeriodClosureId(item.id)}><Printer aria-hidden="true" />{t('cashBook.closingPrint')}</Button></div>
              </article>)}
            </div>
          </section>}
          {!controlsAvailable && enabled && <p className="mb-5 text-sm text-slate-600">{t('cashBook.controlsUnavailable')}</p>}
          {!receiptAttachmentsAvailable && enabled && <p className="mb-5 text-sm text-slate-600">{t('cashBook.receiptAttachUnavailable')}</p>}
          <h2 className="mb-3 text-base font-semibold text-slate-950">{t('cashBook.history')}</h2>
          {transfers.length > 0 && <section className="mb-4 space-y-2" aria-label={t('cashBook.transferHistory')}>
            <h3 className="text-sm font-semibold text-slate-800">{t('cashBook.transferHistory')}</h3>
            {transfers.map((transfer) => {
              const isReversed = transfers.some((item) => item.reversal_of_transfer_id === transfer.id)
              return <article key={transfer.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{registers.find((register) => register.id === transfer.source_register_id)?.name} → {registers.find((register) => register.id === transfer.destination_register_id)?.name} · {formatCashBookAmount(transfer.amount_minor, selectedRegister.currency, intlLocale)}</p>
                  <p className="text-slate-600">{formatDate(transfer.transfer_date, intlLocale)} · {transfer.description} · {transfer.receipt_reference}</p>
                  <p className="text-xs text-slate-500">{t('cashBook.transferId')}: {transfer.id}</p>
                  {transfer.correction_reason && <p className="text-slate-600">{t('cashBook.correctionReason')}: {transfer.correction_reason}</p>}
                </div>
                {canPost && !transfer.reversal_of_transfer_id && !isReversed && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => prepareTransferReversal(transfer)}>{t('cashBook.reverseTransfer')}</Button>}
              </article>
            })}
          </section>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-sm">
              <thead><tr className="border-y border-slate-300 text-left"><th className="p-2">{t('cashBook.incomeKind')}</th><th className="p-2">{t('cashBook.expenseKind')}</th><th className="p-2">{t('kassenbuch.date')}</th><th className="p-2">{t('cashBook.closing')}</th><th className="p-2">{t('cashBook.entryDescription')}</th><th className="p-2">{t('cashBook.receiptNumber')}</th><th className="p-2">{t('cashBook.receiptReference')}</th><th className="p-2" /></tr></thead>
              <tbody>{visibleRows.map((row) => {
                const rowReceipts = receiptsByEntry[row.entry.id] ?? []
                const supersededReceiptIds = new Set(rowReceipts.map((receipt) => receipt.supersedes_receipt_id).filter((id): id is string => Boolean(id)))
                const missingReceipt = (row.entry.kind === 'income' || row.entry.kind === 'expense')
                  && !row.entry.receiptNumber && !row.entry.receiptReference && rowReceipts.length === 0
                return <tr key={row.entry.id} className="border-b border-slate-200 align-top">
                <td className="whitespace-nowrap p-2 text-right">{row.entry.kind !== 'opening' && row.signedAmountMinor > 0 ? formatCashBookAmount(row.signedAmountMinor, selectedRegister.currency, intlLocale) : ''}</td>
                <td className="whitespace-nowrap p-2 text-right">{row.entry.kind !== 'opening' && row.signedAmountMinor < 0 ? formatCashBookAmount(-row.signedAmountMinor, selectedRegister.currency, intlLocale) : ''}</td>
                <td className="whitespace-nowrap p-2">{formatDate(row.entry.date, intlLocale)}<span className="mt-1 block text-xs text-slate-500">{t('cashBook.posted')} · {formatPostedAt(row.entry.createdAt, intlLocale)}</span></td>
                <td className="whitespace-nowrap p-2 text-right">{formatCashBookAmount(row.balanceMinor, selectedRegister.currency, intlLocale)}</td>
                <td className="min-w-40 p-2">{invoiceLinks.has(row.entry.id) && invoiceLinks.get(row.entry.id)
                  ? <Link className="inline-flex min-h-10 scroll-mb-28 items-center underline" href={'/app/invoices?invoiceId=' + invoiceLinks.get(row.entry.id)}>{row.entry.description}</Link>
                  : row.entry.description}<p className="break-all text-xs text-slate-500">{t('cashBook.internalPostingReference')}: {row.entry.id}</p>{row.entry.correctionReason && <p className="text-xs text-slate-500">{row.entry.correctionReason}</p>}</td>
                <td className="whitespace-nowrap p-2">{row.entry.receiptNumber ?? ''}</td>
                <td className="p-2">{row.entry.receiptReference ?? ''}</td>
                <td className="p-2"><div className="flex flex-wrap gap-1">
                  {canOperate && (row.entry.kind === 'income' || row.entry.kind === 'expense') && !balance.rows.some((item) => item.entry.reversesEntryId === row.entry.id) && <Button type="button" variant="outline" size="sm" onClick={() => {
                    setReverseOnly(false)
                    setCorrectionReason('')
                    setCorrectionTarget(entries.find((entry) => entry.id === row.entry.id) ?? null)
                    setCorrectionKind(row.entry.kind === 'expense' ? 'expense' : 'income')
                    setCorrectionAmount(cashBookMinorToInput(Math.abs(row.signedAmountMinor), selectedRegister.currency))
                    setCorrectionDescription(row.entry.description)
                    setCorrectionReceiptNumber(row.entry.receiptNumber ?? '')
                    setCorrectionReceiptReference(row.entry.receiptReference ?? '')
                    setCorrectionDate('')
                  }}>{t('cashBook.correct')}</Button>}
                  {missingReceipt && <p className="w-full text-xs font-medium text-amber-800">{t('cashBook.receiptMissing')}</p>}
                  {rowReceipts.map((attachment) => {
                    const successor = rowReceipts.find((candidate) => candidate.supersedes_receipt_id === attachment.id)
                    return <article className="grid w-full gap-1 border-t border-slate-200 py-2" key={attachment.id}>
                      <p className="break-all text-xs font-medium text-slate-700">{attachment.receipt_description || attachment.original_filename}</p>
                      <p className="break-all text-xs text-slate-500">{attachment.original_filename}{attachment.receipt_date ? ` · ${t('cashBook.receiptDate')}: ${formatDate(attachment.receipt_date, intlLocale)}` : ''}{attachment.external_receipt_number ? ` · ${t('cashBook.externalReceiptNumber')}: ${attachment.external_receipt_number}` : ''}</p>
                      {attachment.supersedes_receipt_id && <p className="break-all text-xs text-slate-500">{t('cashBook.replacesReceipt')}: {attachment.supersedes_receipt_id}{attachment.change_reason ? ` · ${attachment.change_reason}` : ''}</p>}
                      {successor && <p className="break-all text-xs text-slate-500">{t('cashBook.receiptReplacedBy')}: {successor.id}</p>}
                      <span className="flex flex-wrap gap-1">
                        <a className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 px-2 text-xs font-medium text-slate-800 hover:bg-slate-50" href={`/api/kassenbuch/receipts/${attachment.id}?workspaceId=${encodeURIComponent(currentCompanyId ?? '')}`} target="_blank" rel="noreferrer"><Eye className="h-3.5 w-3.5" aria-hidden="true" />{t('cashBook.viewReceipt')}</a>
                        <a className="inline-flex min-h-9 items-center gap-1 rounded-md border border-slate-300 px-2 text-xs font-medium text-slate-800 hover:bg-slate-50" href={`/api/kassenbuch/receipts/${attachment.id}?workspaceId=${encodeURIComponent(currentCompanyId ?? '')}&download=1`}><Download className="h-3.5 w-3.5" aria-hidden="true" />{t('cashBook.downloadReceipt')}</a>
                      </span>
                    </article>
                  })}
                  {canOperate && selectedRegister.active && receiptAttachmentsAvailable && <details className="w-full border-t border-slate-200 pt-2">
                    <summary className="min-h-9 cursor-pointer py-2 text-xs font-medium text-slate-800">{t('cashBook.uploadReceipt')}</summary>
                    <form className="grid min-w-56 gap-2 py-2" onSubmit={(event) => { event.preventDefault(); void uploadReceipt(row.entry.id, event.currentTarget) }}>
                      <label className={labelClass}>{t('cashBook.receiptDate')}<input className={inputClass} name="receiptDate" type="date" required /></label>
                      <label className={labelClass}>{t('cashBook.externalReceiptNumber')}<input className={inputClass} name="externalReceiptNumber" maxLength={120} /></label>
                      <label className={labelClass}>{t('cashBook.receiptDescription')}<input className={inputClass} name="receiptDescription" maxLength={1000} required /></label>
                      {rowReceipts.some((receipt) => !supersededReceiptIds.has(receipt.id)) && <label className={labelClass}>{t('cashBook.replacesReceipt')}<select className={inputClass} name="supersedesReceiptId" defaultValue=""><option value="">{t('cashBook.receiptAddition')}</option>{rowReceipts.filter((receipt) => !supersededReceiptIds.has(receipt.id)).map((receipt) => <option key={receipt.id} value={receipt.id}>{receipt.original_filename}</option>)}</select></label>}
                      <label className={labelClass}>{t('cashBook.receiptChangeReason')}<input className={inputClass} name="changeReason" maxLength={1000} /></label>
                      <label className={labelClass}>{t('cashBook.receiptAttachment')}<input className={inputClass} name="files" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" aria-label={`${t('cashBook.uploadReceipt')}: ${row.entry.description}`} disabled={pending} required /></label>
                      <p className="text-xs text-slate-500">{t('cashBook.receiptPrivateHint')}</p>
                      <Button type="submit" variant="outline" size="sm" disabled={pending}><Upload className="h-4 w-4" aria-hidden="true" />{t('cashBook.uploadReceipt')}</Button>
                    </form>
                  </details>}
                </div></td>
              </tr>})}{visibleRows.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-slate-500">{searchQuery.trim() ? t('cashBook.noMatchingEntries') : t('cashBook.noEntries')}</td></tr>}</tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">{t('cashBook.pageStatus')} {currentPage}/{totalPages} · {sortedRows.length}</p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" aria-label={t('cashBook.previousPage')} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft aria-hidden="true" />{t('cashBook.previousPage')}</Button>
              <Button type="button" variant="outline" size="sm" aria-label={t('cashBook.nextPage')} disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>{t('cashBook.nextPage')}<ChevronRight aria-hidden="true" /></Button>
            </div>
          </div>
          {correctionTarget && canPost && <form onSubmit={postCorrection} className="my-6 grid gap-3 border-y border-slate-200 py-5 sm:grid-cols-2 lg:grid-cols-4">
            <h2 className="text-base font-semibold sm:col-span-2 lg:col-span-4">{t('cashBook.correct')}: {t('cashBook.originalEntry')} {correctionTarget.entry_date}</h2>
            {!invoiceLinks.has(correctionTarget.id) && !correctionTarget.transfer_id && (
              <label className="flex items-center gap-2 sm:col-span-2 lg:col-span-4">
                <input type="checkbox" checked={reverseOnly} onChange={event => setReverseOnly(event.target.checked)} />
                {t('cashBook.reverseOnly')}
              </label>
            )}
            <label className={labelClass}>{t('kassenbuch.date')}<input className={inputClass} type="date" min={latestRequiredDate(correctionTarget.entry_date, selectedRegister.opening_date, nextDate(selectedRegister.closed_through_date))} value={correctionDate} onChange={(event) => setCorrectionDate(event.target.value)} required /></label>
            <label className={labelClass}>{t('cashBook.correctionReason')}<input className={inputClass} value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} required maxLength={2000} /></label>
            {!reverseOnly && <>
            <label className={labelClass}>{t('cashBook.kind')}<select className={inputClass} value={correctionKind} onChange={(event) => setCorrectionKind(event.target.value as 'income' | 'expense')}><option value="income">{t('cashBook.incomeKind')}</option><option value="expense">{t('cashBook.expenseKind')}</option></select></label>
            <label className={labelClass}>{t('cashBook.amount')} ({selectedRegister.currency})<input className={inputClass} inputMode="decimal" value={correctionAmount} onChange={(event) => setCorrectionAmount(event.target.value)} required /></label>
            <label className={`${labelClass} sm:col-span-2 lg:col-span-3`}>{t('cashBook.replacementDescription')}<input className={inputClass} value={correctionDescription} onChange={(event) => setCorrectionDescription(event.target.value)} required maxLength={2000} /></label>
            <label className={labelClass}>{t('cashBook.receiptNumber')}<input className={inputClass} value={correctionReceiptNumber} onChange={(event) => setCorrectionReceiptNumber(event.target.value)} maxLength={120} /></label>
            <label className={labelClass}>{t('cashBook.receiptReference')}<input className={inputClass} value={correctionReceiptReference} onChange={(event) => setCorrectionReceiptReference(event.target.value)} maxLength={500} /></label>
            </>}
            {invalidCorrectionDate && <p className="text-sm text-rose-700 sm:col-span-2 lg:col-span-4" role="alert">{t(selectedRegister.closed_through_date && correctionDate <= selectedRegister.closed_through_date ? 'cashBook.periodClosed' : 'cashBook.invalidDate')}</p>}
            <Button type="submit" disabled={pending || invalidCorrectionDate}>{t(reverseOnly ? 'cashBook.reverseOnly' : 'cashBook.saveCorrection')}</Button>
            <Button type="button" variant="outline" onClick={() => setCorrectionTarget(null)}>{t('common.cancel')}</Button>
          </form>}
          {printAnnualSummary
            ? annualSummaryPrintModel && <CashBookAnnualSummaryPrintDocument model={annualSummaryPrintModel} />
            : printPeriodClosureId
              ? periodClosurePrintModel && <CashBookPeriodClosurePrintDocument model={periodClosurePrintModel} />
            : printReconciliationId
              ? reconciliationPrintModel && <CashBookReconciliationPrintDocument model={reconciliationPrintModel} />
              : printModel && <CashBookPrintDocument model={printModel} density={workspaceSettings.printDensity} />}
        </>
      )}
      {currentCompany && registers.length === 0 && !loading && !error && enabled && <p className="mt-5 text-sm text-slate-600">{t('cashBook.noRegisterSelected')}</p>}
      {registerDialog && <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/40 px-4 py-[max(1rem,env(safe-area-inset-top))] sm:py-12">
        <div ref={registerDialogRef} role="dialog" aria-modal="true" aria-labelledby={registerDialogTitleId} tabIndex={-1} className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto overscroll-contain rounded-md border border-slate-200 bg-white p-5 shadow-xl sm:max-h-[calc(100dvh-6rem)] sm:p-6">
          <h2 id={registerDialogTitleId} className="text-lg font-semibold text-slate-950">{t(registerDialog === 'create' ? 'cashBook.registerCreateTitle' : 'cashBook.registerEditTitle')}</h2>
          <form onSubmit={saveRegister} className="mt-5 grid gap-4">
            <label className={labelClass}>{t('cashBook.registerName')}<input ref={registerNameRef} className={inputClass} value={registerName} onChange={(event) => setRegisterName(event.target.value)} maxLength={120} required /></label>
            <label className={labelClass}>{t('cashBook.registerDescription')}<textarea className={inputClass} value={registerDescription} onChange={(event) => setRegisterDescription(event.target.value)} maxLength={2000} rows={3} /></label>
            <label className={labelClass}>{t('cashBook.currency')}<select className={inputClass} value={registerCurrency} onChange={(event) => setRegisterCurrency(event.target.value)} disabled={registerDialog === 'edit' && Boolean(selectedRegister?.has_entries)}>{currencyOptions.map((option) => <option key={option.code} value={option.code}>{option.code} · {option.label}</option>)}</select></label>
            {registerDialog === 'edit' && selectedRegister?.has_entries && <p className="text-sm text-slate-600">{t('cashBook.currencyLocked')}</p>}
            {error === 'write' && <p className="text-sm text-rose-700" role="alert">{t('cashBook.writeError')}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={pending} onClick={() => setRegisterDialog(null)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={pending || !registerName.trim()}>{t(registerDialog === 'create' ? 'cashBook.createRegister' : 'cashBook.saveRegister')}</Button>
            </div>
          </form>
        </div>
      </div>}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={archiveTarget ? `${t('cashBook.archiveRegister')}: ${archiveTarget.name}` : ''}
        description={t('cashBook.archiveConfirm')}
        confirmLabel={t('cashBook.archiveRegister')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (archiveTarget && await toggleRegister(archiveTarget)) setArchiveTarget(null)
        }}
      />
      <ConfirmDialog
        open={confirmClosePeriod}
        title={`${t(periodType === 'daily' ? 'cashBook.dailyClose' : 'cashBook.monthlyClose')}: ${closureBounds ? `${closureBounds.start}${closureBounds.end !== closureBounds.start ? ` – ${closureBounds.end}` : ''}` : ''}`}
        description={t('cashBook.closePeriodConfirm')}
        confirmLabel={t('cashBook.confirmClosePeriod')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirmClosePeriod(false)}
        onConfirm={async () => {
          if (await closePeriod()) setConfirmClosePeriod(false)
        }}
      />
    </PageContainer>
  )
}
