'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { FINANCE_PAGE_SIZE, FinanceDateFilters, FinanceEmptyState, FinanceListRow, FinanceListShell, FinancePagination, FinanceSearchInput, FinanceRowActions, FinanceSelectionBar, FinanceToolbar, PageContainer, PageHeader, EmptyState, LoadingSkeleton } from "@/components"
import { Building2 } from "lucide-react"
import { createClient } from '@/lib/supabase-client'
import { formatValidationError, incomeSchema, type IncomeForm } from '@/lib/validations'
import { useCompany } from '@/contexts/company-context'
import { insertFinanceCsv } from '@/lib/finance-csv-import'
import { buildCsv, parseCsv } from '@/lib/csv'
import { formatCategoryLabel } from '@/lib/category-labels'
import { loadCompanyBranding } from '@/lib/company-branding'
import { currencyOptions, isSupportedCurrency, normalizeCurrencyCode } from '@/lib/currency'
import { useCurrencyFormat } from '@/contexts/currency-format-context'
import { fetchLatestExchangeRate } from '@/lib/exchange-rates-client'
import { createHistoricalTransactionFxSnapshot, getMoneyConversionPreview, getStoredWorkspaceAmount, mapWithConcurrency, transactionFxInputsChanged } from '@/lib/transaction-fx'
import { useI18n } from '@/contexts/i18n-context'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { IncomeBulkTitleDialog } from '@/components/income-bulk-title-dialog'
import { AppSelect } from '@/components/app-select'
import { getIntlLocale } from '@/lib/i18n-shared'
import { localDateInputValue, filterFinanceRecordsByDate, matchesFinanceSearch, paginateFinanceRecords, selectFinanceRecordsForPrint, sortFinanceRecords } from '@/lib/finance-ui'
import { applyIncomeTitleToSelection } from '@/lib/income-bulk-title'
import { getCsvColumnIndex, normalizeCsvHeader, parseLocalizedAmount, parseTransactionDate, validateSignedAmountInput } from '@/lib/transaction-utils'
import { useOfflineMode } from '@/contexts/offline-mode-context'
import { useLocalDraft } from '@/hooks/use-local-draft'

import { FinanceAuditTimes } from '@/components/finance/finance-list'

interface Income extends IncomeForm {
  readonly created_at: string | null
  readonly updated_at?: string | null
  id: string
  company_id: string
  title?: string | null
  reference?: string | null
  note?: string | null
  client_id?: string | null
  invoice_id?: string | null
  payment_method?: string | null
  workspace_amount?: number | string | null
  workspace_currency?: string | null
  exchange_rate?: number | string | null
  exchange_rate_source?: string | null
  exchange_rate_at?: string | null
  exchange_rate_date?: string | null
}

interface RelatedClient { id: string; name: string; client_company: string | null }
interface RelatedInvoice { id: string; invoice_number: string; client_id: string | null }

type IncomeFormState = Omit<IncomeForm, 'amount'> & {
  amount: string
  title: string
  reference: string
  note: string
  client_id: string
  invoice_id: string
  payment_method: string
}

type IncomeLocalDraft = IncomeFormState & { customCategory: string }

function isMissingOptionalColumn(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(error && ['42703', 'PGRST204', 'PGRST205'].includes(error.code ?? ''))
}

function stripTitle<T extends Record<string, unknown>>(payload: T) {
  const next = { ...payload }
  delete next.title
  return next
}

function stripAccountingFields<T extends Record<string, unknown>>(payload: T) {
  const next = { ...payload }
  delete next.reference
  delete next.note
  delete next.client_id
  delete next.invoice_id
  delete next.payment_method
  return next
}

function uniqueRecentValues(items: Income[], selector: (item: Income) => string | null | undefined) {
  const seen = new Set<string>()
  const values: string[] = []
  for (const item of items) {
    const value = selector(item)?.trim()
    if (!value || seen.has(value.toLowerCase())) continue
    seen.add(value.toLowerCase())
    values.push(value)
    if (values.length >= 12) break
  }
  return values
}

export default function IncomePage() {
  const { format: formatCurrency } = useCurrencyFormat()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [supabase] = useState(() => createClient())
  const { currentCompany, loading: companyLoading } = useCompany()
  const currentWorkspaceIdRef = useRef<string | null>(currentCompany?.id ?? null)
  currentWorkspaceIdRef.current = currentCompany?.id ?? null
  const incomeLoadRequestRef = useRef(0)
  const { isOnline } = useOfflineMode()
  const { locale, t } = useI18n()
  const intlLocale = getIntlLocale(locale)
  const [incomes, setIncomes] = useState<Income[]>([])
  const [clients, setClients] = useState<RelatedClient[]>([])
  const [invoices, setInvoices] = useState<RelatedInvoice[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const consumedQuickCreateRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [editingEntry, setEditingEntry] = useState<Income | null>(null)
  const [formData, setFormData] = useState<IncomeFormState>({
    amount: '',
    title: '',
    description: '',
    category: '',
    reference: '',
    note: '',
    client_id: '',
    invoice_id: '',
    payment_method: '',
    date: localDateInputValue(),
    currency: 'USD',
  })
  const [customCategory, setCustomCategory] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [importing, setImporting] = useState(false)
  const [latestRate, setLatestRate] = useState<string | null>(null)
  const [latestRateLoading, setLatestRateLoading] = useState(false)
  const [printCurrencyMode, setPrintCurrencyMode] = useState<'workspace' | 'both'>('both')
  const [groupReportsByMonth, setGroupReportsByMonth] = useState(false)
  const [sortBy, setSortBy] = useState<'date' | 'amount' | 'title'>('date')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc')
  const [filterFromDate, setFilterFromDate] = useState('')
  const [filterToDate, setFilterToDate] = useState('')
  const [companyLogo, setCompanyLogo] = useState('')
  const [companyAddress, setCompanyAddress] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [selectedIncomeIds, setSelectedIncomeIds] = useState<string[]>([])
  const [showBulkTitleDialog, setShowBulkTitleDialog] = useState(false)
  const [bulkTitleSubmitting, setBulkTitleSubmitting] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(FINANCE_PAGE_SIZE)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const restoredDraftKeyRef = useRef<string | null>(null)
  const formWorkspaceRef = useRef<string | null>(null)
  const { draft: incomeDraft, loading: incomeDraftLoading, save: saveIncomeDraft, discard: discardIncomeDraft } = useLocalDraft<IncomeLocalDraft>('income', currentCompany?.id)
  const isBusinessWorkspace = currentCompany?.type === 'business'
  const categoryOptions = currentCompany?.type === 'business'
    ? ['Sales', 'Service', 'Invoice Payment', 'Salary', 'Other']
    : ['Salary', 'Freelance', 'Investment', 'Other']
  const titleSuggestions = useMemo(() => uniqueRecentValues(incomes, (income) => income.title || income.description), [incomes])
  const conversionPreview = getMoneyConversionPreview(formData.amount, latestRate, currentCompany?.currency ?? 'USD')
  const descriptionSuggestions = useMemo(() => uniqueRecentValues(incomes, (income) => income.description), [incomes])
  const categorySuggestions = useMemo(() => uniqueRecentValues(incomes, (income) => income.category), [incomes])
  const availableIncomeCategories = useMemo(
    () => [...new Set(incomes.map((income) => income.category).filter(Boolean))].sort((left, right) => left.localeCompare(right, intlLocale)),
    [incomes, intlLocale]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setGroupReportsByMonth(window.localStorage.getItem('leonety-group-reports-by-month') === 'true')
    }, 0)

    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    const nextWorkspaceId = currentCompany?.id ?? null
    if (formWorkspaceRef.current === nextWorkspaceId) return
    formWorkspaceRef.current = nextWorkspaceId
    restoredDraftKeyRef.current = null
    setSelectedIncomeIds([])
    setEditingEntry(null)
    setShowForm(false)
    setCustomCategory('')
    setFormData({
      amount: '', title: '', description: '', category: '', reference: '', note: '',
      client_id: '', invoice_id: '', payment_method: '',
      currency: normalizeCurrencyCode(currentCompany?.currency ?? 'USD'),
      date: localDateInputValue(),
    })
  }, [currentCompany?.currency, currentCompany?.id])

  useEffect(() => {
    if (searchParams.get('create') !== '1') {
      consumedQuickCreateRef.current = false
      return
    }
    if (!currentCompany || consumedQuickCreateRef.current) return
    consumedQuickCreateRef.current = true
    setEditingEntry(null)
    setShowForm(true)
    router.replace('/app/income', { scroll: false })
  }, [currentCompany, router, searchParams])

  useEffect(() => {
    if (!incomeDraft || incomeDraft.workspaceId !== currentCompany?.id || restoredDraftKeyRef.current === incomeDraft.key) return
    restoredDraftKeyRef.current = incomeDraft.key
    setFormData(incomeDraft.payload)
    setCustomCategory(incomeDraft.payload.customCategory)
    setEditingEntry(null)
    setShowForm(true)
    setSuccessMessage(t('offline.draftRestored'))
  }, [currentCompany?.id, incomeDraft, t])

  useEffect(() => {
    if (incomeDraftLoading || !showForm || editingEntry) return
    const hasMeaningfulInput = Boolean(
      formData.amount || formData.title || formData.description || formData.category ||
      formData.reference || formData.note || formData.client_id || formData.invoice_id ||
      formData.payment_method || customCategory
    )
    if (!hasMeaningfulInput) return
    const timeout = window.setTimeout(() => {
      void saveIncomeDraft({ ...formData, customCategory }).catch(() => undefined)
    }, 600)
    return () => window.clearTimeout(timeout)
  }, [customCategory, editingEntry, formData, incomeDraftLoading, saveIncomeDraft, showForm])

  useEffect(() => {
    if (!currentCompany) return
    const branding = loadCompanyBranding(currentCompany.id)
    setCompanyLogo(branding.logo)
    setCompanyAddress(branding.address)
  }, [currentCompany])

  const loadIncomes = useCallback(async () => {
    const requestId = ++incomeLoadRequestRef.current
    if (!currentCompany) {
      setIncomes([])
      setClients([])
      setInvoices([])
      setSelectedIncomeIds([])
      setLoading(false)
      return
    }

    try {
      setLoading(true)
      setErrorMessage('')
      setIncomes([])
      setClients([])
      setInvoices([])
      setSelectedIncomeIds([])
      setFormData((prev) => ({ ...prev, currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD') }))

      const [incomeResult, clientResult, invoiceResult] = await Promise.all([
        supabase.from('incomes').select('*').eq('company_id', currentCompany.id).order('date', { ascending: false }),
        supabase.from('clients').select('id, name, client_company').eq('company_id', currentCompany.id).order('name'),
        supabase.from('invoices').select('id, invoice_number, client_id').eq('company_id', currentCompany.id).order('issue_date', { ascending: false }),
      ])

      if (incomeResult.error) throw incomeResult.error
      if (clientResult.error) throw clientResult.error
      if (invoiceResult.error) throw invoiceResult.error
      if (requestId !== incomeLoadRequestRef.current || currentWorkspaceIdRef.current !== currentCompany.id) return
      setIncomes((incomeResult.data ?? []).map((item) => ({ ...item, amount: Number(item.amount) })))
      setClients((clientResult.data ?? []) as RelatedClient[])
      setInvoices((invoiceResult.data ?? []) as RelatedInvoice[])
    } catch (error) {
      if (requestId !== incomeLoadRequestRef.current || currentWorkspaceIdRef.current !== currentCompany.id) return
      console.error('Failed to load incomes:', error)
      setErrorMessage(t('income.loadFailed'))
    } finally {
      if (requestId === incomeLoadRequestRef.current && currentWorkspaceIdRef.current === currentCompany?.id) setLoading(false)
    }
  }, [currentCompany, supabase, t])

  useEffect(() => {
    loadIncomes()
  }, [loadIncomes])

  useEffect(() => {
    const loadLatestRate = async () => {
      if (!currentCompany) return

      const fromCurrency = normalizeCurrencyCode(formData.currency)
      const toCurrency = normalizeCurrencyCode(currentCompany.currency ?? 'USD')

      if (fromCurrency === toCurrency) {
        setLatestRate('1')
        return
      }

      try {
        setLatestRateLoading(true)
        const data = await fetchLatestExchangeRate(fromCurrency, toCurrency)
        setLatestRate(data.rate)
      } catch (error) {
        console.error('Failed to load latest income exchange rate:', error)
        setLatestRate(null)
      } finally {
        setLatestRateLoading(false)
      }
    }

    void loadLatestRate()
  }, [currentCompany, formData.currency])

  const retryRateLookup = async () => {
    if (!currentCompany) return
    const from = normalizeCurrencyCode(formData.currency)
    const to = normalizeCurrencyCode(currentCompany.currency ?? 'USD')
    if (from === to) {
      setLatestRate('1')
      return
    }
    setLatestRateLoading(true)
    setLatestRate(null)
    try {
      setLatestRate((await fetchLatestExchangeRate(from, to)).rate)
    } catch {
      setLatestRate(null)
    } finally {
      setLatestRateLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSuccessMessage('')
    setErrorMessage('')

    if (!currentCompany) {
      setErrorMessage(t('common.noWorkspaceSelected'))
      return
    }

    if (!isOnline) {
      if (editingEntry) {
        setErrorMessage(t('offline.requiresConnection'))
        return
      }
      try {
        await saveIncomeDraft({ ...formData, customCategory })
        setSuccessMessage(t('offline.savedLocally'))
      } catch {
        setErrorMessage(t('offline.storageUnavailable'))
      }
      return
    }

    setSubmitting(true)
    try {
      const desiredTitle = formData.title.trim()
      const effectiveCategory = isBusinessWorkspace ? (formData.category || 'Sales') : formData.category
      const fallbackDescription = effectiveCategory && effectiveCategory !== 'Other'
        ? formatCategoryLabel(effectiveCategory, t)
        : formData.description
      const parsedAmount = validateSignedAmountInput(formData.amount, {
        required: t('transactions.amountRequired'),
        invalid: t('transactions.amountInvalid'),
        nonZero: t('transactions.amountNonZero'),
      })
      const validatedData = incomeSchema.parse({
        ...formData,
        amount: parsedAmount,
        category: effectiveCategory,
        currency: normalizeCurrencyCode(formData.currency),
        description: fallbackDescription,
      })
      const category = validatedData.category === 'Other' ? customCategory || 'Other' : validatedData.category
      const financialFieldsChanged = Boolean(editingEntry && transactionFxInputsChanged(editingEntry, validatedData))
      const fxResult = !editingEntry || financialFieldsChanged
        ? await createHistoricalTransactionFxSnapshot(validatedData.amount, validatedData.currency, currentCompany.currency ?? 'USD', validatedData.date)
        : null
      const fxSnapshot = fxResult?.snapshot ?? null
      const payload = {
        title: desiredTitle || null,
        description: validatedData.description,
        date: validatedData.date,
        category,
        amount: validatedData.amount,
        currency: validatedData.currency,
        company_id: currentCompany.id,
        reference: formData.reference.trim() || null,
        note: formData.note.trim() || null,
        client_id: formData.client_id || null,
        invoice_id: formData.invoice_id || null,
        payment_method: formData.payment_method || null,
        ...(fxSnapshot ?? {}),
      }
      let titleFallback = false
      let accountingFallback = false

      const saveIncome = async (value: Record<string, unknown>) => editingEntry
        ? await supabase.from('incomes').update(value).eq('id', editingEntry.id).eq('company_id', currentCompany.id)
        : await supabase.from('incomes').insert(value)

      {
        let { error } = await saveIncome(payload)
        if (isMissingOptionalColumn(error)) {
          accountingFallback = Boolean(formData.reference || formData.note || formData.client_id || formData.invoice_id || formData.payment_method)
          const fallback = await saveIncome(stripAccountingFields(payload))
          error = fallback.error
        }
        if (isMissingOptionalColumn(error)) {
          const fallback = await saveIncome(stripTitle(stripAccountingFields(payload)))
          error = fallback.error
          titleFallback = !error && Boolean(desiredTitle)
        }
        if (error) throw error
        const baseMessage = editingEntry ? t('income.updated') : t('income.created')
        const migrationMessage = accountingFallback
          ? t('income.accountingFieldsMigrationRequired')
          : titleFallback ? t('transactions.titleMigrationRequired') : ''
        const unavailableMessage = fxResult && !fxResult.verified ? ` ${t('currencySnapshot.historicalUnavailable')}` : ''
        setSuccessMessage(`${baseMessage}${unavailableMessage}${migrationMessage ? ` ${migrationMessage}` : ''}`)
      }

      void discardIncomeDraft().catch(() => undefined)

      setFormData({
        amount: '',
        title: '',
        description: '',
        category: '',
        reference: '',
        note: '',
        client_id: '',
        invoice_id: '',
        payment_method: '',
        currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD'),
        date: localDateInputValue(),
      })
      setCustomCategory('')
      setShowForm(false)
      setEditingEntry(null)
      loadIncomes()
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch (error) {
      console.error('Income submit error:', formatValidationError(error))
      setErrorMessage(error instanceof Error && error.message === 'FX_RATE_UNAVAILABLE'
        ? t('currencySnapshot.rateUnavailable')
        : isMissingOptionalColumn(error as { code?: string; message?: string })
          ? t('currencySnapshot.migrationRequired')
          : formatValidationError(error))
      window.setTimeout(() => setErrorMessage(''), 5000)
    } finally {
      setSubmitting(false)
    }
  }

  const handleEdit = (entry: Income) => {
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }
    setEditingEntry(entry)
    setFormData({
      amount: String(entry.amount),
      title: entry.title ?? '',
      description: entry.description,
      category: entry.category,
      reference: entry.reference ?? '',
      note: entry.note ?? '',
      client_id: entry.client_id ?? '',
      invoice_id: entry.invoice_id ?? '',
      payment_method: entry.payment_method ?? '',
      date: entry.date,
      currency: normalizeCurrencyCode(entry.currency),
    })
    setShowForm(true)
  }

  const handleDuplicate = async (entry: Income) => {
    if (!currentCompany) return
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }

    const fxResult = await createHistoricalTransactionFxSnapshot(entry.amount, entry.currency, currentCompany.currency ?? 'USD', entry.date)
    const fxSnapshot = fxResult.snapshot
    const payload = {
      title: entry.title ?? null,
      description: entry.description,
      date: entry.date,
      category: entry.category,
      amount: Number(entry.amount),
      currency: normalizeCurrencyCode(entry.currency),
      company_id: currentCompany.id,
      note: entry.note ?? null,
      client_id: entry.client_id ?? null,
      payment_method: entry.payment_method ?? null,
      ...fxSnapshot,
    }

    try {
      let { error } = await supabase.from('incomes').insert(payload)
      if (isMissingOptionalColumn(error)) {
        const fallback = await supabase.from('incomes').insert(stripTitle(stripAccountingFields(payload)))
        error = fallback.error
      }
      if (error) throw error
      await loadIncomes()
      setSuccessMessage(`${t('income.duplicated')}${fxResult.verified ? '' : ` ${t('currencySnapshot.historicalUnavailable')}`}`)
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch (error) {
      console.error('Income duplicate error:', error)
      setErrorMessage(t('income.duplicateFailed'))
      window.setTimeout(() => setErrorMessage(''), 5000)
    }
  }

  const handleDelete = async (id: string) => {
    if (!currentCompany) return
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }

    try {
      const { error } = await supabase.from('incomes').delete().eq('id', id).eq('company_id', currentCompany.id)
      if (error) throw error
      setSelectedIncomeIds((current) => current.filter((selectedId) => selectedId !== id))
      loadIncomes()
      setSuccessMessage(t('income.deleted'))
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to delete income')
      window.setTimeout(() => setErrorMessage(''), 5000)
    }
  }

  const handleExportCSV = () => {
    if (sortedIncomes.length === 0) {
      setErrorMessage(t('time.noDataExport'))
      window.setTimeout(() => setErrorMessage(''), 3000)
      return
    }

    const missingWorkspaceAmount = sortedIncomes.filter((income) => getWorkspaceAmount(income) === null).length
    if (printCurrencyMode === 'workspace' && missingWorkspaceAmount > 0) {
      setErrorMessage(t('currencySnapshot.incompleteTotal').replace('{count}', String(missingWorkspaceAmount)))
      return
    }
    const headers = [t('common.date'), t('transactions.titleLabel'), t('common.description'), t('common.category'),
      printCurrencyMode === 'both' ? t('currencySnapshot.originalAmount') : t('common.amount'),
      printCurrencyMode === 'both' ? t('currencySnapshot.originalCurrency') : t('common.currency'),
      ...(printCurrencyMode === 'both' ? [t('currencySnapshot.workspaceAmount'), t('currencySnapshot.workspaceCurrency')] : [])]
    const rows = sortedIncomes.map((income) => {
      const storedWorkspaceAmount = getStoredWorkspaceAmount({ ...income, legacyWorkspaceCurrency: currentCompany?.currency })
      const originalValues = [income.amount, income.currency]
      const workspaceValues = [storedWorkspaceAmount ?? t('currencySnapshot.noSnapshot'), income.workspace_currency ?? currentCompany?.currency ?? '']
      return [income.date, income.title ?? '', income.description, formatCategoryLabel(income.category, t),
        ...(printCurrencyMode === 'both' ? [...originalValues, ...workspaceValues] : workspaceValues)]
    })
    const csv = buildCsv([headers, ...rows])
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `incomes-${localDateInputValue()}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const getWorkspaceAmount = (income: Income) => {
    const amount = getStoredWorkspaceAmount({ ...income, legacyWorkspaceCurrency: currentCompany?.currency })
    return amount === null ? null : Number(amount)
  }
  const formatWorkspaceTotals = (items: Income[]) => {
    const totals = items.reduce<Record<string, number>>((acc, income) => {
      const amount = getWorkspaceAmount(income)
      if (amount === null) return acc
      const currency = normalizeCurrencyCode(income.workspace_currency ?? currentCompany?.currency ?? income.currency)
      acc[currency] = (acc[currency] ?? 0) + amount
      return acc
    }, {})
    return Object.entries(totals).map(([currency, amount]) => formatCurrency(amount, currency, intlLocale)).join(' · ')
      || formatCurrency(0, currentCompany?.currency ?? 'USD', intlLocale)
  }

  const sortedIncomes = useMemo(() => {
    const filtered = filterFinanceRecordsByDate(incomes, filterFromDate, filterToDate).filter((income) => {
      const matchesSearch = matchesFinanceSearch(searchQuery, [income.title, income.description, income.category, income.reference])
      return matchesSearch && (!categoryFilter || income.category === categoryFilter)
    })
    return sortFinanceRecords(filtered, sortBy, sortDirection, intlLocale)
  }, [categoryFilter, filterFromDate, filterToDate, incomes, intlLocale, searchQuery, sortBy, sortDirection])
  const financePage = useMemo(() => paginateFinanceRecords(sortedIncomes, page, pageSize), [page, pageSize, sortedIncomes])
  const totalPages = financePage.totalPages
  const paginatedIncomes = financePage.items
  useEffect(() => setPage((current) => Math.min(current, totalPages)), [totalPages])
  useEffect(() => setPage(1), [categoryFilter, filterFromDate, filterToDate, searchQuery, sortBy, sortDirection])

  const visibleIncomeIds = useMemo(() => paginatedIncomes.map((income) => income.id), [paginatedIncomes])
  const selectedIncomeIdSet = useMemo(() => new Set(selectedIncomeIds), [selectedIncomeIds])
  const allVisibleSelected = visibleIncomeIds.length > 0 && visibleIncomeIds.every((id) => selectedIncomeIdSet.has(id))

  const toggleVisibleSelection = (checked: boolean) => {
    setSelectedIncomeIds((current) => {
      const next = new Set(current)
      for (const id of visibleIncomeIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return [...next]
    })
  }

  const toggleIncomeSelection = (id: string, checked: boolean) => {
    setSelectedIncomeIds((current) => checked
      ? [...new Set([...current, id])]
      : current.filter((currentId) => currentId !== id)
    )
  }

  const handleBulkTitleUpdate = async (title: string) => {
    if (!currentCompany || selectedIncomeIds.length === 0 || bulkTitleSubmitting) return
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }

    setBulkTitleSubmitting(true)
    setErrorMessage('')
    setSuccessMessage('')

    try {
      const response = await fetch('/api/income/bulk-title', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: currentCompany.id,
          incomeIds: selectedIncomeIds,
          title,
        }),
      })
      const result = await response.json().catch(() => ({})) as { updatedCount?: number }

      if (!response.ok || result.updatedCount !== selectedIncomeIds.length) {
        throw new Error('bulk_income_title_update_failed')
      }

      const updatedCount = result.updatedCount
      setIncomes((current) => applyIncomeTitleToSelection(current, selectedIncomeIds, title))
      setSelectedIncomeIds([])
      setShowBulkTitleDialog(false)
      setSuccessMessage(t('income.bulkUpdated').replace('{count}', String(updatedCount)))
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch {
      setErrorMessage(t('income.bulkUpdateFailed'))
      window.setTimeout(() => setErrorMessage(''), 5000)
    } finally {
      setBulkTitleSubmitting(false)
    }
  }

  const groupIncomes = (items: Income[]) => items.reduce<Record<string, Income[]>>((groups, income) => {
    const key = income.date.slice(0, 7)
    return {
      ...groups,
      [key]: [...(groups[key] ?? []), income],
    }
  }, {})
  const displayGroups = groupReportsByMonth ? Object.entries(groupIncomes(paginatedIncomes)).sort(([left], [right]) => sortDirection === 'asc' ? left.localeCompare(right) : right.localeCompare(left)) : [['all', paginatedIncomes] as const]
  const printableIncomes = selectFinanceRecordsForPrint(sortedIncomes, selectedIncomeIds)
  const printGroups = groupReportsByMonth ? Object.entries(groupIncomes(printableIncomes)).sort(([left], [right]) => sortDirection === 'asc' ? left.localeCompare(right) : right.localeCompare(left)) : [['all', printableIncomes] as const]
  const hasForeignCurrencySnapshots = printableIncomes.some((income) => income.workspace_amount !== null && income.workspace_amount !== undefined
    && normalizeCurrencyCode(income.currency) !== normalizeCurrencyCode(income.workspace_currency ?? currentCompany?.currency ?? 'USD'))
  const formatMonthLabel = (monthKey: string) => {
    if (monthKey === 'all') return ''
    const [year, month] = monthKey.split('-').map(Number)
    return new Date(year, month - 1, 1).toLocaleDateString(intlLocale, { month: 'long', year: 'numeric' })
  }

  const renderPrintAmount = (income: Income) => {
    const originalAmount = `${Number(income.amount).toFixed(2)} ${income.currency}`
    const workspaceAmount = getWorkspaceAmount(income)
    const workspaceCurrency = normalizeCurrencyCode(income.workspace_currency ?? currentCompany?.currency ?? 'USD')
    if (normalizeCurrencyCode(income.currency) === workspaceCurrency
      || (normalizeCurrencyCode(income.currency) === normalizeCurrencyCode(currentCompany?.currency ?? 'USD') && workspaceAmount === null)) return originalAmount
    if (workspaceAmount === null) return `${originalAmount} · ${t('currencySnapshot.noSnapshot')}`
    const baseText = formatCurrency(workspaceAmount, workspaceCurrency, intlLocale)
    return printCurrencyMode === 'both' ? `${originalAmount} (${baseText})` : baseText
  }

  const handlePrint = () => {
    if (printableIncomes.length === 0) {
      setErrorMessage(t('time.noDataPrint'))
      window.setTimeout(() => setErrorMessage(''), 3000)
      return
    }

    const previousTitle = document.title
    document.title = ' '
    window.print()
    window.setTimeout(() => {
      document.title = previousTitle
    }, 500)
  }

  const handleImportCSV = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file || !currentCompany) return
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      event.target.value = ''
      return
    }

    setImporting(true)
    setSuccessMessage('')
    setErrorMessage('')

    try {
      const rows = parseCsv(await file.text())
      if (rows.length < 2) {
        throw new Error(t('transactions.importEmpty'))
      }

      const header = rows[0].map(normalizeCsvHeader)
      const dateIndex = getCsvColumnIndex(header, ['date'])
      const descriptionIndex = getCsvColumnIndex(header, ['description', 'name', 'title'])
      const titleIndex = getCsvColumnIndex(header, ['title'])
      const categoryIndex = getCsvColumnIndex(header, ['category'])
      const amountIndex = getCsvColumnIndex(header, ['amount'])
      const currencyIndex = getCsvColumnIndex(header, ['currency'])

      if ([dateIndex, descriptionIndex, categoryIndex, amountIndex, currencyIndex].some((index) => index === -1)) {
        throw new Error(t('transactions.importMissingColumns'))
      }

      const payload = await mapWithConcurrency(rows.slice(1), 4, async (columns, index) => {
        const rowNumber = index + 2
        const date = parseTransactionDate(columns[dateIndex] ?? '')
        const description = columns[descriptionIndex]?.trim()
        const title = titleIndex >= 0 ? columns[titleIndex]?.trim() ?? '' : ''
        const category = columns[categoryIndex]?.trim()
        const amount = parseLocalizedAmount(columns[amountIndex] ?? '')
        const currency = normalizeCurrencyCode(columns[currencyIndex] || currentCompany.currency || 'USD')

        if (!date) {
          throw new Error(t('transactions.importRowInvalidDate').replace('{row}', String(rowNumber)))
        }

        if (!description) {
          throw new Error(t('transactions.importRowDescriptionRequired').replace('{row}', String(rowNumber)))
        }

        if (!category) {
          throw new Error(t('transactions.importRowCategoryRequired').replace('{row}', String(rowNumber)))
        }

        if (!Number.isFinite(amount)) {
          throw new Error(t('transactions.importRowAmountInvalid').replace('{row}', String(rowNumber)))
        }

        if (amount === 0) {
          throw new Error(t('transactions.importRowAmountNonZero').replace('{row}', String(rowNumber)))
        }

        if (!isSupportedCurrency(currency)) {
          throw new Error(t('transactions.importRowUnsupportedCurrency').replace('{row}', String(rowNumber)))
        }

        const { snapshot: fxSnapshot } = await createHistoricalTransactionFxSnapshot(amount, currency, currentCompany.currency ?? 'USD', date)
        return {
          company_id: currentCompany.id,
          date,
          title: title || description,
          description,
          category,
          amount: Number(amount.toFixed(2)),
          currency,
          ...fxSnapshot,
        }
      })

      let { error } = await insertFinanceCsv(payload, values => supabase.from('incomes').insert(values))
      if (isMissingOptionalColumn(error)) {
        const fallback = await insertFinanceCsv(payload.map(stripTitle), values => supabase.from('incomes').insert(values))
        error = fallback.error
      }
      if (error) throw error

      const unavailableCount = payload.filter((item) => item.workspace_amount === null).length
      const importedMessage = t('transactions.importedRows').replace('{count}', String(payload.length))
      setSuccessMessage(`${importedMessage}${unavailableCount > 0 ? ` ${t('currencySnapshot.unverifiedCount').replace('{count}', String(unavailableCount))}` : ''}`)
      await loadIncomes()
    } catch (error) {
      console.error('Income CSV import failed:', error)
      setErrorMessage(error instanceof Error ? error.message : t('transactions.importFailed'))
    } finally {
      setImporting(false)
      event.target.value = ''
      window.setTimeout(() => {
        setSuccessMessage('')
        setErrorMessage('')
      }, 4000)
    }
  }

  if (companyLoading || loading) {
    return (
      <PageContainer>
        <PageHeader title={t('income.title')} description={t('income.description')} />
        <LoadingSkeleton />
      </PageContainer>
    )
  }

  if (!currentCompany) {
    return (
      <PageContainer>
        <PageHeader title={t('income.title')} description={t('income.description')} />
        <EmptyState
          icon={Building2}
          title={t('common.noWorkspaceSelected')}
          description={t('dashboard.noWorkspace')}
          action={{ label: t('common.goToOnboarding'), onClick: () => router.push('/onboarding') }}
        />
      </PageContainer>
    )
  }

  return (
    <PageContainer>
      <input ref={fileInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleImportCSV} />
      <PageHeader title={t('income.title')} description={t('income.pageDescription').replace('{workspace}', currentCompany.name)}>
        <Button onClick={() => { setShowForm(!showForm); setEditingEntry(null) }}>
          {showForm ? t('common.cancel') : t('income.add')}
        </Button>
      </PageHeader>
      <FinanceToolbar
        filtersLabel={t('finance.filters')}
        utilitiesLabel={t('finance.utilities')}
        alwaysVisibleFilters={<FinanceDateFilters
          fromDate={filterFromDate}
          toDate={filterToDate}
          onFromDateChange={(value) => { setFilterFromDate(value); setSelectedIncomeIds([]) }}
          onToDateChange={(value) => { setFilterToDate(value); setSelectedIncomeIds([]) }}
          locale={locale}
          fromLabel={t('dashboard.filterFrom')}
          toLabel={t('dashboard.filterTo')}
          presetLabel={t('dashboard.periodPreset')}
          presetLabels={{ thisMonth: t('dashboard.periodThisMonth'), lastMonth: t('dashboard.periodLastMonth'), thisYear: t('dashboard.periodThisYear'), all: t('dashboard.periodAllTime'), custom: t('dashboard.periodCustom') }}
          invalidRangeLabel={t('finance.invalidDateRange')}
        />}
        primaryAction={incomes.length > 0 ? <Button variant="outline" onClick={handlePrint} size="sm">{selectedIncomeIds.length > 0 ? `${t('common.print')} · ${t('finance.selectedCount').replace('{count}', String(printableIncomes.length))}` : t('common.print')}</Button> : undefined}
        filters={incomes.length > 0 ? <>
          <FinanceSearchInput value={searchQuery} onChange={(value) => { setSearchQuery(value); setSelectedIncomeIds([]) }} label={t('finance.search')} placeholder={t('finance.searchPlaceholder')} />
          <AppSelect value={groupReportsByMonth ? 'month' : 'default'} onChange={(value) => setGroupReportsByMonth(value === 'month')} options={[{ value: 'default', label: t('common.noMonthGrouping') }, { value: 'month', label: t('common.groupByMonth') }]} ariaLabel={t('common.groupByMonth')} className="w-full lg:w-48" />
          <AppSelect value={categoryFilter} onChange={(value) => { setCategoryFilter(value); setSelectedIncomeIds([]) }} options={[{ value: '', label: t('transactions.allCategories') }, ...availableIncomeCategories.map((category) => ({ value: category, label: formatCategoryLabel(category, t) }))]} ariaLabel={t('common.category')} className="w-full lg:w-48" />
        </> : undefined}
        sortingLabel={t('common.sortBy')}
        sorting={incomes.length > 0 ? <>
          <AppSelect value={sortBy} onChange={(value) => setSortBy(value as 'date' | 'amount' | 'title')} options={[{ value: 'date', label: t('common.sortDate') }, { value: 'amount', label: t('common.sortAmount') }, { value: 'title', label: t('common.sortTitle') }]} ariaLabel={t('common.sortBy')} className="w-full lg:w-36" />
          <AppSelect value={sortDirection} onChange={(value) => setSortDirection(value as 'asc' | 'desc')} options={[{ value: 'desc', label: t('common.descending') }, { value: 'asc', label: t('common.ascending') }]} ariaLabel={t('common.sortDirection')} className="w-full lg:w-40" />
        </> : undefined}
        utilities={<>
          <p className="w-full text-xs text-slate-600">{t('finance.exportScope')} {t('finance.printScope')}</p>
          <Button variant="outline" onClick={() => fileInputRef.current?.click()} size="sm" disabled={importing}>{importing ? t('transactions.importing') : t('common.importCsv')}</Button>
          {incomes.length > 0 && <Button variant="outline" onClick={handleExportCSV} size="sm">{t('common.exportCsv')}</Button>}
          {hasForeignCurrencySnapshots && <AppSelect value={printCurrencyMode} onChange={(value) => setPrintCurrencyMode(value as 'workspace' | 'both')} options={[{ value: 'workspace', label: t('currencySnapshot.workspaceOnly') }, { value: 'both', label: t('currencySnapshot.originalAndWorkspace') }]} ariaLabel={t('common.currency')} className="w-full sm:w-56" />}
        </>}
      />

      <div className="print-area print-report hidden">
        <div className="mb-4 flex items-start gap-3">
          {companyLogo ? (
            <img src={companyLogo} alt={currentCompany.name} className="h-12 w-12 object-contain" />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-md bg-slate-100 text-lg font-semibold text-slate-600">
              {currentCompany.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="text-xl font-semibold">{currentCompany.name}</h1>
            <p className="text-sm text-slate-600">{t('income.report')}</p>
            <p className="text-xs text-slate-600">{t('common.workspaceType')}: {currentCompany.type}</p>
            <p className="text-xs text-slate-600">{t('common.generated')}: {new Date().toLocaleString(intlLocale)}</p>
            <p className="text-xs text-slate-600">{t('common.period')}: {filterFromDate || '...'} - {filterToDate || '...'}</p>
            <p className="text-xs text-slate-600">{t('common.filters')}: {t('common.sortBy')} {sortBy}, {t('common.sortDirection')} {sortDirection}</p>
            {companyAddress && <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{companyAddress}</p>}
          </div>
        </div>
        {printGroups.map(([groupKey, groupItems]) => (
          <section key={groupKey} className="mb-8">
            {groupReportsByMonth && <h2 className="mb-3 text-lg font-semibold">{formatMonthLabel(groupKey)}</h2>}
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th className="border p-2 text-left">{t('common.date')}</th>
                  <th className="border p-2 text-left">{t('transactions.titleLabel')}</th>
                  <th className="border p-2 text-left">{t('common.description')}</th>
                  <th className="border p-2 text-left">{t('common.category')}</th>
                  <th className="border p-2 text-right">{t('common.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {groupItems.map((income) => (
                  <tr key={`print-${income.id}`}>
                    <td className="border p-2">{new Date(`${income.date}T00:00:00`).toLocaleDateString(intlLocale)}</td>
                    <td className="border p-2">{income.title || '-'}</td>
                    <td className="border p-2">{income.description}</td>
                    <td className="border p-2">{formatCategoryLabel(income.category, t)}</td>
                    <td className="border p-2 text-right">{renderPrintAmount(income)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}

        <p className="mt-4 text-right font-semibold">
          {t('common.total')}: {formatWorkspaceTotals(printableIncomes)}
          {printableIncomes.some((income) => normalizeCurrencyCode(income.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && getWorkspaceAmount(income) === null) && (
            <span className="mt-1 block text-xs font-normal text-amber-800">{t('currencySnapshot.incompleteTotal').replace('{count}', String(printableIncomes.filter((income) => normalizeCurrencyCode(income.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && getWorkspaceAmount(income) === null).length))}</span>
          )}
        </p>
      </div>

      {successMessage && <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-4 text-green-800">{successMessage}</div>}
      {errorMessage && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-red-800">{errorMessage}</div>}

      {showForm && !editingEntry && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>{editingEntry ? t('income.edit') : t('income.add')}</CardTitle>
          </CardHeader>
          <CardContent>
            {incomeDraft && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <strong>{t('offline.localDraft')}</strong>
                <span>{isOnline ? t('offline.draftRestored') : t('offline.savedLocally')}</span>
                <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => void discardIncomeDraft().then(() => {
                  setShowForm(false)
                  setFormData({ amount: '', title: '', description: '', category: '', reference: '', note: '', client_id: '', invoice_id: '', payment_method: '', currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD'), date: localDateInputValue() })
                  setCustomCategory('')
                })}>{t('offline.discardDraft')}</Button>
              </div>
            )}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium">{t('common.amount')}</label>
                <input type="text" inputMode="decimal" value={formData.amount} onChange={(e) => setFormData({ ...formData, amount: e.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.amountPlaceholder')} required />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">{t('transactions.titleLabel')}</label>
                <input type="text" list="income-title-suggestions" value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.titlePlaceholder')} />
                <datalist id="income-title-suggestions">{titleSuggestions.map((value) => <option key={value} value={value} />)}</datalist>
              </div>
              {isBusinessWorkspace && (
                <div>
                  <label className="mb-1 block text-sm font-medium">{t('common.category')}</label>
                  <AppSelect
                    value={formData.category || 'Sales'}
                    onChange={(value) => setFormData({ ...formData, category: value })}
                    options={categoryOptions.map((option) => ({ value: option, label: formatCategoryLabel(option, t) }))}
                  />
                </div>
              )}
              {isBusinessWorkspace ? (
                <div>
                  <label className="mb-1 block text-sm font-medium">{t('common.description')}</label>
                  <input
                    type="text"
                    list="income-description-suggestions"
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value, category: formData.category || 'Sales' })}
                    className="w-full rounded-md border px-3 py-2"
                    placeholder={t('common.description')}
                  />
                  <datalist id="income-description-suggestions">{descriptionSuggestions.map((value) => <option key={value} value={value} />)}</datalist>
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-sm font-medium">{t('common.category')}</label>
                  <AppSelect
                    value={formData.category}
                    onChange={(value) => setFormData({ ...formData, category: value })}
                    options={[
                      { value: '', label: t('income.categoryPlaceholder'), disabled: true },
                      ...categoryOptions.map((option) => ({ value: option, label: formatCategoryLabel(option, t) })),
                    ]}
                  />
                  {formData.category === 'Other' && (
                    <div className="mt-2 space-y-2">
                      <input type="text" list="income-category-suggestions" value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} className="w-full rounded-md border px-3 py-2" placeholder={t('income.customCategory')} required />
                      <datalist id="income-category-suggestions">{categorySuggestions.map((value) => <option key={value} value={value} />)}</datalist>
                      <input type="text" list="income-description-suggestions" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('common.description')} required />
                    </div>
                  )}
                </div>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('income.client')} <span className="font-normal text-slate-500">({t('income.optional')})</span></span>
                  <AppSelect
                    value={formData.client_id}
                    onChange={(value) => setFormData({ ...formData, client_id: value, invoice_id: value ? formData.invoice_id : '' })}
                    options={[{ value: '', label: t('income.noClient') }, ...clients.map((client) => ({ value: client.id, label: client.client_company || client.name }))]}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('income.invoiceReference')} <span className="font-normal text-slate-500">({t('income.optional')})</span></span>
                  <AppSelect
                    value={formData.invoice_id}
                    onChange={(value) => {
                      const invoice = invoices.find((item) => item.id === value)
                      setFormData({ ...formData, invoice_id: value, client_id: invoice?.client_id || formData.client_id })
                    }}
                    options={[
                      { value: '', label: t('income.noInvoice') },
                      ...invoices.filter((invoice) => !formData.client_id || invoice.client_id === formData.client_id).map((invoice) => ({ value: invoice.id, label: invoice.invoice_number })),
                    ]}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('income.reference')} <span className="font-normal text-slate-500">({t('income.optional')})</span></span>
                  <input value={formData.reference} onChange={(event) => setFormData({ ...formData, reference: event.target.value })} className="w-full rounded-md border px-3 py-2" />
                </label>
                <label className="space-y-1">
                  <span className="text-sm font-medium">{t('income.paymentMethod')} <span className="font-normal text-slate-500">({t('income.optional')})</span></span>
                  <AppSelect value={formData.payment_method} onChange={(value) => setFormData({ ...formData, payment_method: value })} options={[
                    { value: '', label: t('common.none') },
                    { value: 'cash', label: t('invoices.paymentCash') },
                    { value: 'bank_transfer', label: t('invoices.paymentBankTransfer') },
                    { value: 'card', label: t('invoices.paymentCard') },
                  ]} />
                </label>
                <label className="space-y-1 md:col-span-2">
                  <span className="text-sm font-medium">{t('income.note')} <span className="font-normal text-slate-500">({t('income.optional')})</span></span>
                  <textarea value={formData.note} onChange={(event) => setFormData({ ...formData, note: event.target.value })} className="min-h-20 w-full rounded-md border px-3 py-2" />
                </label>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium">{t('common.date')}</label>
                  <input type="date" value={formData.date} onChange={(e) => setFormData({ ...formData, date: e.target.value })} className="w-full rounded-md border px-3 py-2" required />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium">{t('common.currency')}</label>
                  <AppSelect
                    value={formData.currency}
                    onChange={(value) => setFormData({ ...formData, currency: normalizeCurrencyCode(value) })}
                    options={currencyOptions.map((option) => ({ value: option.code, label: `${option.code} - ${option.label}` }))}
                  />
                </div>
              </div>
              <Button type="submit" disabled={submitting}>{!isOnline ? t('offline.saveLocalDraft') : submitting ? t('common.loading') : t('income.save')}</Button>
              <div className="text-sm text-slate-500">
                {latestRateLoading
                    ? t('currencySnapshot.rateLoading')
                    : latestRate === null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD')
                      ? t('currencySnapshot.rateUnavailable')
                    : t('income.latestRate')
                      .replace('{from}', normalizeCurrencyCode(formData.currency))
                      .replace('{rate}', Number(latestRate ?? '1').toFixed(4))
                      .replace('{to}', normalizeCurrencyCode(currentCompany.currency ?? 'USD'))}
                {conversionPreview !== null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && (
                  <span className="mt-1 block">{t('currencySnapshot.preview').replace('{amount}', formatCurrency(Number(conversionPreview), currentCompany.currency ?? 'USD', intlLocale))}</span>
                )}
                {latestRate === null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && (
                  <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void retryRateLookup()} disabled={latestRateLoading}>{t('currencySnapshot.retry')}</Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {selectedIncomeIds.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-blue-50 px-3 py-1 text-sm">
          <span aria-live="polite">{t('finance.selectedCount').replace('{count}', String(selectedIncomeIds.length))}</span>
          <Button size="sm" onClick={() => setShowBulkTitleDialog(true)}>{t('income.bulkEdit')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelectedIncomeIds([])}>{t('common.cancel')}</Button>
        </div>
      )}
      {sortedIncomes.length === 0 ? (
        <FinanceEmptyState filtered={incomes.length > 0} emptyTitle={t('income.noEntries')} emptyDescription={t('income.emptyDescription')} filteredTitle={t('finance.filteredEmptyTitle')} filteredDescription={t('finance.filteredEmptyDescription')} action={{ label: t('income.add'), onClick: () => { setShowForm(true); setEditingEntry(null) } }} />
      ) : (
        <div className="space-y-4">
          {displayGroups.map(([groupKey, groupItems], index) => (
            <div key={groupKey} className="space-y-4">
              {groupReportsByMonth && <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{formatMonthLabel(groupKey)}</h2>}
              <FinanceListShell selectPage={index === 0 && <FinanceSelectionBar checked={allVisibleSelected} partial={visibleIncomeIds.some(id => selectedIncomeIdSet.has(id))} onCheckedChange={toggleVisibleSelection} selectVisibleLabel={t('finance.selectVisible')} />} titleLabel={t('transactions.titleLabel')} categoryLabel={t('common.category')} dateLabel={t('common.date')} amountLabel={t('common.amount')} selectionLabel={t('transactions.select')} actionsLabel={t('finance.actions')}>
              {groupItems.map((income) => (
            <div key={income.id}>
              <FinanceListRow
                title={income.title || income.description}
                description={income.title ? income.description : undefined}
                category={formatCategoryLabel(income.category, t)}
                date={new Date(`${income.date}T00:00:00`).toLocaleDateString(intlLocale)}
                amount={getWorkspaceAmount(income) === null
                  ? formatCurrency(Number(income.amount), income.currency)
                  : formatCurrency(getWorkspaceAmount(income)!, income.workspace_currency ?? currentCompany.currency ?? 'USD')}
                conversionStatus={normalizeCurrencyCode(income.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && getWorkspaceAmount(income) === null
                  ? { label: t('currencySnapshot.noSnapshotShort'), detail: t('currencySnapshot.noSnapshot') }
                  : undefined}
                amountDetail={normalizeCurrencyCode(income.currency) !== normalizeCurrencyCode(income.workspace_currency ?? currentCompany.currency ?? 'USD') && getWorkspaceAmount(income) !== null
                  ? formatCurrency(Number(income.amount), income.currency, intlLocale)
                  : undefined}
                conversionRate={normalizeCurrencyCode(income.currency) !== normalizeCurrencyCode(income.workspace_currency ?? currentCompany.currency ?? 'USD') && getWorkspaceAmount(income) !== null
                  ? { rate: income.exchange_rate, source: income.exchange_rate_source, rateDate: income.exchange_rate_date, fromCurrency: normalizeCurrencyCode(income.currency), toCurrency: normalizeCurrencyCode(income.workspace_currency ?? currentCompany.currency), locale: intlLocale, label: t('currencySnapshot.rate') }
                  : undefined}
                selection={<label className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-md hover:bg-blue-50"><input type="checkbox" checked={selectedIncomeIdSet.has(income.id)} onChange={(event) => toggleIncomeSelection(income.id, event.target.checked)} className="size-4 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2" /><span className="sr-only">{t('income.bulkSelectRow').replace('{title}', income.title || income.description)}</span></label>}
                actions={<FinanceRowActions title={income.title || income.description} onEdit={() => handleEdit(income)}
                  onDuplicate={() => void handleDuplicate(income)} onDelete={() => setDeleteId(income.id)} />}
              />
            {editingEntry?.id === income.id && (
              <Card className="border-primary/30 bg-slate-50">
                <CardContent className="p-4">
                  <form onSubmit={handleSubmit} className="grid min-w-0 gap-3 md:grid-cols-2 lg:grid-cols-3">
                    <FinanceAuditTimes record={editingEntry} locale={intlLocale} />
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('common.amount')}</span><input type="text" inputMode="decimal" value={formData.amount} onChange={(event) => setFormData({ ...formData, amount: event.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.amountPlaceholder')} required /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('transactions.titleLabel')}</span><input list="income-title-suggestions" value={formData.title} onChange={(event) => setFormData({ ...formData, title: event.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.titlePlaceholder')} /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('common.category')}</span><input list="income-category-suggestions" value={formData.category} onChange={(event) => setFormData({ ...formData, category: event.target.value })} className="w-full rounded-md border px-3 py-2" /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('common.description')}</span><input list="income-description-suggestions" value={formData.description} onChange={(event) => setFormData({ ...formData, description: event.target.value })} className="w-full rounded-md border px-3 py-2" /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('income.reference')}</span><input value={formData.reference} onChange={(event) => setFormData({ ...formData, reference: event.target.value })} className="w-full rounded-md border px-3 py-2" /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('common.date')}</span><input type="date" value={formData.date} onChange={(event) => setFormData({ ...formData, date: event.target.value })} className="w-full rounded-md border px-3 py-2" required /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('income.client')}</span><AppSelect value={formData.client_id} onChange={(value) => setFormData({ ...formData, client_id: value })} options={[{ value: '', label: t('income.noClient') }, ...clients.map((client) => ({ value: client.id, label: client.client_company || client.name }))]} /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('income.invoiceReference')}</span><AppSelect value={formData.invoice_id} onChange={(value) => setFormData({ ...formData, invoice_id: value })} options={[{ value: '', label: t('income.noInvoice') }, ...invoices.map((invoice) => ({ value: invoice.id, label: invoice.invoice_number }))]} /></label>
                    <label className="space-y-1"><span className="text-xs font-medium text-slate-600">{t('income.paymentMethod')}</span><AppSelect value={formData.payment_method} onChange={(value) => setFormData({ ...formData, payment_method: value })} options={[{ value: '', label: t('common.none') }, { value: 'cash', label: t('invoices.paymentCash') }, { value: 'bank_transfer', label: t('invoices.paymentBankTransfer') }, { value: 'card', label: t('invoices.paymentCard') }]} /></label>
                    <label className="space-y-1 md:col-span-2 lg:col-span-3"><span className="text-xs font-medium text-slate-600">{t('income.note')}</span><textarea value={formData.note} onChange={(event) => setFormData({ ...formData, note: event.target.value })} className="min-h-20 w-full rounded-md border px-3 py-2" /></label>
                    <div className="flex gap-2 md:col-span-2 lg:col-span-3">
                      <Button type="submit">{t('common.saveChanges')}</Button>
                      <Button type="button" variant="outline" onClick={() => { setEditingEntry(null); setShowForm(false) }}>{t('common.cancel')}</Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            )}
            </div>
              ))}
              </FinanceListShell>
            </div>
          ))}
          <FinancePagination page={financePage.page} totalPages={totalPages} totalItems={sortedIncomes.length} label={t('finance.pagination')} previousLabel={t('finance.previous')} nextLabel={t('finance.next')} onPageChange={setPage} pageSize={pageSize} pageSizeLabel={t('finance.pageSize')} onPageSizeChange={(value) => { setPageSize(value); setPage(1) }} />
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleteId)}
        title={t('common.confirmDelete')}
        description={t('income.deleteConfirm')}
        confirmLabel={t('common.deleteAnyway')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={() => setDeleteId(null)}
        onConfirm={async () => {
          const id = deleteId
          if (id) await handleDelete(id)
          setDeleteId(null)
        }}
      />
      {showBulkTitleDialog && (
        <IncomeBulkTitleDialog
          submitting={bulkTitleSubmitting}
          labels={{
            title: t('income.bulkDialogTitle').replace('{count}', String(selectedIncomeIds.length)),
            warning: t('income.bulkWarning').replace('{count}', String(selectedIncomeIds.length)),
            changeTitle: t('income.bulkChangeTitle'),
            titleLabel: t('transactions.titleLabel'),
            titlePlaceholder: t('transactions.titlePlaceholder'),
            titleRequired: t('income.bulkTitleRequired'),
            cancel: t('common.cancel'),
            update: t('income.bulkUpdateButton').replace('{count}', String(selectedIncomeIds.length)),
          }}
          onCancel={() => {
            if (!bulkTitleSubmitting) setShowBulkTitleDialog(false)
          }}
          onSubmit={(title) => void handleBulkTitleUpdate(title)}
        />
      )}
    </PageContainer>
  )
}
