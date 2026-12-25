'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { FINANCE_PAGE_SIZE, FinanceDateFilters, FinanceEmptyState, FinanceListRow, FinanceListShell, FinancePagination, FinanceSearchInput, FinanceRowActions, FinanceSelectionBar, FinanceToolbar, PageContainer, PageHeader, EmptyState, LoadingSkeleton } from "@/components"
import { Building2 } from "lucide-react"
import { createClient } from '@/lib/supabase-client'
import { expenseSchema, formatValidationError, type ExpenseForm } from '@/lib/validations'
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
import { AppSelect } from '@/components/app-select'
import { getIntlLocale } from '@/lib/i18n-shared'
import { localDateInputValue, filterFinanceRecordsByDate, matchesFinanceSearch, paginateFinanceRecords, selectFinanceRecordsForPrint, sortFinanceRecords } from '@/lib/finance-ui'
import { getCsvColumnIndex, normalizeCsvHeader, parseLocalizedAmount, parseTransactionDate, validateSignedAmountInput } from '@/lib/transaction-utils'
import { useOfflineMode } from '@/contexts/offline-mode-context'
import { useLocalDraft } from '@/hooks/use-local-draft'
import { SavedTableViews } from '@/components/saved-table-views'
import type { ExpenseTableViewState } from '@/lib/saved-table-views'
import { getIncomingEInvoiceMessages } from '@/lib/incoming-e-invoice-i18n'

import { FinanceAuditTimes } from '@/components/finance/finance-list'

interface Expense extends ExpenseForm {
  readonly created_at: string | null
  readonly updated_at?: string | null
  id: string
  company_id: string
  title?: string | null
  workspace_amount?: number | string | null
  workspace_currency?: string | null
  exchange_rate?: number | string | null
  exchange_rate_source?: string | null
  exchange_rate_at?: string | null
  exchange_rate_date?: string | null
}

type ExpenseFormState = Omit<ExpenseForm, 'amount'> & { amount: string; title: string }
type ExpenseLocalDraft = ExpenseFormState & { customCategory: string }

function isMissingOptionalColumn(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(error && ['42703', 'PGRST204', 'PGRST205'].includes(error.code ?? ''))
}

function stripTitle<T extends Record<string, unknown>>(payload: T) {
  const next = { ...payload }
  delete next.title
  return next
}

function uniqueRecentValues(items: Expense[], selector: (item: Expense) => string | null | undefined) {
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

export default function ExpensesPage() {
  const { format: formatCurrency } = useCurrencyFormat()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [supabase] = useState(() => createClient())
  const { currentCompany, loading: companyLoading } = useCompany()
  const currentWorkspaceIdRef = useRef<string | null>(currentCompany?.id ?? null)
  currentWorkspaceIdRef.current = currentCompany?.id ?? null
  const expenseLoadRequestRef = useRef(0)
  const { isOnline, userId } = useOfflineMode()
  const { locale, t } = useI18n()
  const intlLocale = getIntlLocale(locale)
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const consumedQuickCreateRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [editingEntry, setEditingEntry] = useState<Expense | null>(null)
  const [formData, setFormData] = useState<ExpenseFormState>({
    amount: '',
    title: '',
    description: '',
    category: '',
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
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<string[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(FINANCE_PAGE_SIZE)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const restoredDraftKeyRef = useRef<string | null>(null)
  const incomingPrefillRef = useRef<string | null>(null)
  const formWorkspaceRef = useRef<string | null>(null)
  const { draft: expenseDraft, loading: expenseDraftLoading, save: saveExpenseDraft, discard: discardExpenseDraft } = useLocalDraft<ExpenseLocalDraft>('expense', currentCompany?.id)
  const categoryOptions = ['Food', 'Utilities', 'Rent', 'Other']
  const applySavedExpenseView = useCallback((view: ExpenseTableViewState) => {
    setSelectedExpenseIds([])
    setSearchQuery(view.searchQuery)
    setCategoryFilter(view.categoryFilter)
    setGroupReportsByMonth(view.groupReportsByMonth)
    setFilterFromDate(view.filterFromDate)
    setFilterToDate(view.filterToDate)
    setSortBy(view.sortBy)
    setSortDirection(view.sortDirection)
    if (view.pageSize) setPageSize(view.pageSize)
    setPage(1)
  }, [])
  const titleSuggestions = useMemo(() => uniqueRecentValues(expenses, (expense) => expense.title || expense.description), [expenses])
  const conversionPreview = getMoneyConversionPreview(formData.amount, latestRate, currentCompany?.currency ?? 'USD')
  const descriptionSuggestions = useMemo(() => uniqueRecentValues(expenses, (expense) => expense.description), [expenses])
  const categorySuggestions = useMemo(() => uniqueRecentValues(expenses, (expense) => expense.category), [expenses])
  const availableExpenseCategories = useMemo(
    () => [...new Set(expenses.map((expense) => expense.category).filter(Boolean))].sort((left, right) => left.localeCompare(right, intlLocale)),
    [expenses, intlLocale]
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
    setSelectedExpenseIds([])
    setEditingEntry(null)
    setShowForm(false)
    setCustomCategory('')
    setFormData({
      amount: '', title: '', description: '', category: '',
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
    router.replace('/app/expenses', { scroll: false })
  }, [currentCompany, router, searchParams])

  useEffect(() => {
    const incomingId = searchParams.get('incoming')
    if (!incomingId || !currentCompany || incomingPrefillRef.current === incomingId) return
    incomingPrefillRef.current = incomingId
    let active = true
    void fetch(`/api/incoming-e-invoices/${encodeURIComponent(incomingId)}?companyId=${encodeURIComponent(currentCompany.id)}&view=data`, { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) throw new Error('incoming_invoice_load_failed')
        const document = result.document
        if (!document || document.processing_status !== 'valid') throw new Error('incoming_invoice_not_valid')
        const summary = document.invoice_data?.summary
        if (!summary?.taxInclusiveTotal || !summary.currency || !summary.issueDate) throw new Error('incoming_invoice_fields_missing')
        if (!active) return
        const seller = summary.seller?.name?.trim() || getIncomingEInvoiceMessages(locale).seller
        setEditingEntry(null)
        setFormData({
          amount: summary.taxInclusiveTotal,
          title: `${seller}${summary.number ? ` · ${summary.number}` : ''}`.slice(0, 160),
          description: getIncomingEInvoiceMessages(locale).expenseDescription.replace('{number}', summary.number || ''),
          category: 'Other',
          date: summary.issueDate,
          currency: summary.currency,
        })
        setCustomCategory('Other')
        setShowForm(true)
        setErrorMessage('')
        router.replace('/app/expenses', { scroll: false })
      })
      .catch(() => {
        if (active) setErrorMessage(getIncomingEInvoiceMessages(locale).error)
      })
    return () => { active = false }
  }, [currentCompany, locale, router, searchParams])

  useEffect(() => {
    if (!expenseDraft || expenseDraft.workspaceId !== currentCompany?.id || restoredDraftKeyRef.current === expenseDraft.key) return
    restoredDraftKeyRef.current = expenseDraft.key
    setFormData(expenseDraft.payload)
    setCustomCategory(expenseDraft.payload.customCategory)
    setEditingEntry(null)
    setShowForm(true)
    setSuccessMessage(t('offline.draftRestored'))
  }, [currentCompany?.id, expenseDraft, t])

  useEffect(() => {
    if (expenseDraftLoading || !showForm || editingEntry) return
    const hasMeaningfulInput = Boolean(formData.amount || formData.title || formData.description || formData.category || customCategory)
    if (!hasMeaningfulInput) return
    const timeout = window.setTimeout(() => {
      void saveExpenseDraft({ ...formData, customCategory }).catch(() => undefined)
    }, 600)
    return () => window.clearTimeout(timeout)
  }, [customCategory, editingEntry, expenseDraftLoading, formData, saveExpenseDraft, showForm])

  useEffect(() => {
    if (!currentCompany) return
    const branding = loadCompanyBranding(currentCompany.id)
    setCompanyLogo(branding.logo)
    setCompanyAddress(branding.address)
  }, [currentCompany])

  const loadExpenses = useCallback(async () => {
    const requestId = ++expenseLoadRequestRef.current
    if (!currentCompany) {
      setExpenses([])
      setSelectedExpenseIds([])
      setLoading(false)
      return
    }

    try {
      setLoading(true)
      setErrorMessage('')
      setExpenses([])
      setSelectedExpenseIds([])
      setFormData((prev) => ({ ...prev, currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD') }))

      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .eq('company_id', currentCompany.id)
        .order('date', { ascending: false })

      if (error) throw error
      if (requestId !== expenseLoadRequestRef.current || currentWorkspaceIdRef.current !== currentCompany.id) return
      setExpenses((data ?? []).map((item) => ({ ...item, amount: Number(item.amount) })))
    } catch (error) {
      if (requestId !== expenseLoadRequestRef.current || currentWorkspaceIdRef.current !== currentCompany.id) return
      console.error('Failed to load expenses:', error)
      setErrorMessage(t('expenses.loadFailed'))
    } finally {
      if (requestId === expenseLoadRequestRef.current && currentWorkspaceIdRef.current === currentCompany?.id) setLoading(false)
    }
  }, [currentCompany, supabase, t])

  useEffect(() => {
    loadExpenses()
  }, [loadExpenses])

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
        console.error('Failed to load latest expense exchange rate:', error)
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
        await saveExpenseDraft({ ...formData, customCategory })
        setSuccessMessage(t('offline.savedLocally'))
      } catch {
        setErrorMessage(t('offline.storageUnavailable'))
      }
      return
    }

    setSubmitting(true)
    try {
      const desiredTitle = formData.title.trim()
      if (!desiredTitle) {
        setErrorMessage(t('expenses.titleRequired'))
        return
      }
      const isOtherExpense = formData.category === 'Other'
      const parsedAmount = validateSignedAmountInput(formData.amount, {
        required: t('transactions.amountRequired'),
        invalid: t('transactions.amountInvalid'),
        nonZero: t('transactions.amountNonZero'),
      })
      const validatedData = expenseSchema.parse({
        ...formData,
        amount: parsedAmount,
        description: formData.description,
      })
      const category = isOtherExpense ? customCategory.trim() || 'Other' : validatedData.category
      const financialFieldsChanged = Boolean(editingEntry && transactionFxInputsChanged(editingEntry, validatedData))
      const fxResult = !editingEntry || financialFieldsChanged
        ? await createHistoricalTransactionFxSnapshot(validatedData.amount, validatedData.currency, currentCompany.currency ?? 'USD', validatedData.date)
        : null
      const fxSnapshot = fxResult?.snapshot ?? null
      const payload = {
        title: desiredTitle,
        description: validatedData.description,
        date: validatedData.date,
        category,
        amount: validatedData.amount,
        currency: validatedData.currency,
        company_id: currentCompany.id,
        ...(fxSnapshot ?? {}),
      }

      void discardExpenseDraft().catch(() => undefined)
      let titleFallback = false

      if (editingEntry) {
        let { error } = await supabase
          .from('expenses')
          .update(payload)
          .eq('id', editingEntry.id)
          .eq('company_id', currentCompany.id)
        if (isMissingOptionalColumn(error)) {
          const fallback = await supabase
            .from('expenses')
            .update(stripTitle(payload))
            .eq('id', editingEntry.id)
            .eq('company_id', currentCompany.id)
          error = fallback.error
          titleFallback = !error && Boolean(desiredTitle)
        }
        if (error) throw error
        const baseMessage = titleFallback ? `${t('expenses.updated')} ${t('transactions.titleMigrationRequired')}` : t('expenses.updated')
        setSuccessMessage(`${baseMessage}${fxResult && !fxResult.verified ? ` ${t('currencySnapshot.historicalUnavailable')}` : ''}`)
      } else {
        let { error } = await supabase.from('expenses').insert(payload)
        if (isMissingOptionalColumn(error)) {
          const fallback = await supabase.from('expenses').insert(stripTitle(payload))
          error = fallback.error
          titleFallback = !error && Boolean(desiredTitle)
        }
        if (error) throw error
        const baseMessage = titleFallback ? `${t('expenses.created')} ${t('transactions.titleMigrationRequired')}` : t('expenses.created')
        setSuccessMessage(`${baseMessage}${fxResult && !fxResult.verified ? ` ${t('currencySnapshot.historicalUnavailable')}` : ''}`)
      }

      setFormData({
        amount: '',
        title: '',
        description: '',
        category: '',
        currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD'),
        date: localDateInputValue(),
      })
      setCustomCategory('')
      setShowForm(false)
      setEditingEntry(null)
      loadExpenses()
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch (error) {
      console.error('Expense submit error:', formatValidationError(error))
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

  const handleEdit = (entry: Expense) => {
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }
    setEditingEntry(entry)
    setCustomCategory('')
    setFormData({
      amount: String(entry.amount),
      title: entry.title ?? '',
      description: entry.description,
      category: entry.category,
      date: entry.date,
      currency: normalizeCurrencyCode(entry.currency),
    })
    setShowForm(true)
  }

  const handleDuplicate = async (entry: Expense) => {
    if (!currentCompany) return
    if (!isOnline) {
      setErrorMessage(t('offline.requiresConnection'))
      return
    }

    const fxResult = await createHistoricalTransactionFxSnapshot(entry.amount, entry.currency, currentCompany.currency ?? 'USD', entry.date)
    const fxSnapshot = fxResult.snapshot
    const payload = {
      title: entry.title ?? entry.description,
      description: entry.title ? entry.description : '',
      date: entry.date,
      category: entry.category,
      amount: Number(entry.amount),
      currency: normalizeCurrencyCode(entry.currency),
      company_id: currentCompany.id,
      ...fxSnapshot,
    }

    try {
      let { error } = await supabase.from('expenses').insert(payload)
      if (isMissingOptionalColumn(error)) {
        const fallback = await supabase.from('expenses').insert({ ...stripTitle(payload), description: payload.description || payload.title })
        error = fallback.error
      }
      if (error) throw error
      await loadExpenses()
      setSuccessMessage(`${t('expenses.duplicated')}${fxResult.verified ? '' : ` ${t('currencySnapshot.historicalUnavailable')}`}`)
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch (error) {
      console.error('Expense duplicate error:', error)
      setErrorMessage(t('expenses.duplicateFailed'))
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
      const { error } = await supabase.from('expenses').delete().eq('id', id).eq('company_id', currentCompany.id)
      if (error) throw error
      setSelectedExpenseIds((current) => current.filter((selectedId) => selectedId !== id))
      loadExpenses()
      setSuccessMessage(t('expenses.deleted'))
      window.setTimeout(() => setSuccessMessage(''), 3000)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to delete expense')
      window.setTimeout(() => setErrorMessage(''), 5000)
    }
  }

  const handleExportCSV = () => {
    if (sortedExpenses.length === 0) {
      setErrorMessage(t('time.noDataExport'))
      window.setTimeout(() => setErrorMessage(''), 3000)
      return
    }

    const missingWorkspaceAmount = sortedExpenses.filter((expense) => getWorkspaceAmount(expense) === null).length
    if (printCurrencyMode === 'workspace' && missingWorkspaceAmount > 0) {
      setErrorMessage(t('currencySnapshot.incompleteTotal').replace('{count}', String(missingWorkspaceAmount)))
      return
    }
    const headers = [t('common.date'), t('transactions.titleLabel'), t('common.description'), t('common.category'),
      printCurrencyMode === 'both' ? t('currencySnapshot.originalAmount') : t('common.amount'),
      printCurrencyMode === 'both' ? t('currencySnapshot.originalCurrency') : t('common.currency'),
      ...(printCurrencyMode === 'both' ? [t('currencySnapshot.workspaceAmount'), t('currencySnapshot.workspaceCurrency')] : [])]
    const rows = sortedExpenses.map((expense) => {
      const storedWorkspaceAmount = getStoredWorkspaceAmount({ ...expense, legacyWorkspaceCurrency: currentCompany?.currency })
      const originalValues = [expense.amount, expense.currency]
      const workspaceValues = [storedWorkspaceAmount ?? t('currencySnapshot.noSnapshot'), expense.workspace_currency ?? currentCompany?.currency ?? '']
      return [expense.date, expense.title ?? '', expense.description, formatCategoryLabel(expense.category, t),
        ...(printCurrencyMode === 'both' ? [...originalValues, ...workspaceValues] : workspaceValues)]
    })
    const csv = buildCsv([headers, ...rows])
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `expenses-${localDateInputValue()}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const getWorkspaceAmount = (expense: Expense) => {
    const amount = getStoredWorkspaceAmount({ ...expense, legacyWorkspaceCurrency: currentCompany?.currency })
    return amount === null ? null : Number(amount)
  }
  const formatWorkspaceTotals = (items: Expense[]) => {
    const totals = items.reduce<Record<string, number>>((acc, expense) => {
      const amount = getWorkspaceAmount(expense)
      if (amount === null) return acc
      const currency = normalizeCurrencyCode(expense.workspace_currency ?? currentCompany?.currency ?? expense.currency)
      acc[currency] = (acc[currency] ?? 0) + amount
      return acc
    }, {})
    return Object.entries(totals).map(([currency, amount]) => formatCurrency(amount, currency, intlLocale)).join(' · ')
      || formatCurrency(0, currentCompany?.currency ?? 'USD', intlLocale)
  }

  const sortedExpenses = useMemo(() => {
    const filtered = filterFinanceRecordsByDate(expenses, filterFromDate, filterToDate).filter((expense) => {
      const matchesSearch = matchesFinanceSearch(searchQuery, [expense.title, expense.description, expense.category])
      return matchesSearch && (!categoryFilter || expense.category === categoryFilter)
    })
    return sortFinanceRecords(filtered, sortBy, sortDirection, intlLocale)
  }, [categoryFilter, expenses, filterFromDate, filterToDate, intlLocale, searchQuery, sortBy, sortDirection])
  const financePage = useMemo(() => paginateFinanceRecords(sortedExpenses, page, pageSize), [page, pageSize, sortedExpenses])
  const totalPages = financePage.totalPages
  const paginatedExpenses = financePage.items
  useEffect(() => setPage((current) => Math.min(current, totalPages)), [totalPages])
  useEffect(() => setPage(1), [categoryFilter, filterFromDate, filterToDate, searchQuery, sortBy, sortDirection])

  const visibleExpenseIds = useMemo(() => paginatedExpenses.map((expense) => expense.id), [paginatedExpenses])
  const selectedExpenseIdSet = useMemo(() => new Set(selectedExpenseIds), [selectedExpenseIds])
  const allVisibleSelected = visibleExpenseIds.length > 0 && visibleExpenseIds.every((id) => selectedExpenseIdSet.has(id))

  const toggleVisibleSelection = (checked: boolean) => {
    setSelectedExpenseIds((current) => {
      const next = new Set(current)
      for (const id of visibleExpenseIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return [...next]
    })
  }

  const toggleExpenseSelection = (id: string, checked: boolean) => {
    setSelectedExpenseIds((current) => checked
      ? [...new Set([...current, id])]
      : current.filter((currentId) => currentId !== id)
    )
  }

  const groupExpenses = (items: Expense[]) => items.reduce<Record<string, Expense[]>>((groups, expense) => {
    const key = expense.date.slice(0, 7)
    return {
      ...groups,
      [key]: [...(groups[key] ?? []), expense],
    }
  }, {})
  const displayGroups = groupReportsByMonth ? Object.entries(groupExpenses(paginatedExpenses)).sort(([left], [right]) => sortDirection === 'asc' ? left.localeCompare(right) : right.localeCompare(left)) : [['all', paginatedExpenses] as const]
  const printableExpenses = selectFinanceRecordsForPrint(sortedExpenses, selectedExpenseIds)
  const printGroups = (groupReportsByMonth ? Object.entries(groupExpenses(printableExpenses)).sort(([left], [right]) => sortDirection === 'asc' ? left.localeCompare(right) : right.localeCompare(left)) : [['all', printableExpenses] as const]).filter(([, groupItems]) => groupItems.length > 0)
  const hasForeignCurrencySnapshots = printableExpenses.some((expense) => expense.workspace_amount !== null && expense.workspace_amount !== undefined
    && normalizeCurrencyCode(expense.currency) !== normalizeCurrencyCode(expense.workspace_currency ?? currentCompany?.currency ?? 'USD'))
  const formatMonthLabel = (monthKey: string) => {
    if (monthKey === 'all') return ''
    const [year, month] = monthKey.split('-').map(Number)
    return new Date(year, month - 1, 1).toLocaleDateString(intlLocale, { month: 'long', year: 'numeric' })
  }

  const renderPrintAmount = (expense: Expense) => {
    const originalAmount = `${Number(expense.amount).toFixed(2)} ${expense.currency}`
    const workspaceAmount = getWorkspaceAmount(expense)
    const workspaceCurrency = normalizeCurrencyCode(expense.workspace_currency ?? currentCompany?.currency ?? 'USD')
    if (normalizeCurrencyCode(expense.currency) === workspaceCurrency
      || (normalizeCurrencyCode(expense.currency) === normalizeCurrencyCode(currentCompany?.currency ?? 'USD') && workspaceAmount === null)) return originalAmount
    if (workspaceAmount === null) return `${originalAmount} · ${t('currencySnapshot.noSnapshot')}`
    const baseText = formatCurrency(workspaceAmount, workspaceCurrency, intlLocale)
    return printCurrencyMode === 'both' ? `${originalAmount} (${baseText})` : baseText
  }

  const handlePrint = () => {
    if (printableExpenses.length === 0) {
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

        const { snapshot: fxSnapshot } = await createHistoricalTransactionFxSnapshot(Number(amount.toFixed(2)), currency, currentCompany.currency ?? 'USD', date)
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

      let { error } = await insertFinanceCsv(payload, values => supabase.from('expenses').insert(values))
      if (isMissingOptionalColumn(error)) {
        const fallback = await insertFinanceCsv(payload.map(stripTitle), values => supabase.from('expenses').insert(values))
        error = fallback.error
      }
      if (error) throw error

      const unavailableCount = payload.filter((item) => item.workspace_amount === null).length
      const importedMessage = t('transactions.importedRows').replace('{count}', String(payload.length))
      setSuccessMessage(`${importedMessage}${unavailableCount > 0 ? ` ${t('currencySnapshot.unverifiedCount').replace('{count}', String(unavailableCount))}` : ''}`)
      await loadExpenses()
    } catch (error) {
      console.error('Expense CSV import failed:', error)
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
        <PageHeader title={t('expenses.title')} description={t('expenses.description')} />
        <LoadingSkeleton />
      </PageContainer>
    )
  }

  if (!currentCompany) {
    return (
      <PageContainer>
        <PageHeader title={t('expenses.title')} description={t('expenses.description')} />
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
      <PageHeader title={t('expenses.title')} description={t('expenses.pageDescription').replace('{workspace}', currentCompany.name)}>
        <Button asChild variant="outline"><Link href="/app/expenses/incoming">{getIncomingEInvoiceMessages(locale).title}</Link></Button>
        <Button onClick={() => { setShowForm(!showForm); setEditingEntry(null) }}>
          {showForm ? t('common.cancel') : t('expenses.add')}
        </Button>
      </PageHeader>
      <SavedTableViews
        kind="expenses"
        userId={userId}
        workspaceId={currentCompany.id}
        state={{ searchQuery, categoryFilter, groupReportsByMonth, filterFromDate, filterToDate, sortBy, sortDirection, pageSize }}
        applyDefault={!searchParams.toString()}
        onApply={applySavedExpenseView}
        compact
      />
      <FinanceToolbar
        filtersLabel={t('finance.filters')}
        utilitiesLabel={t('finance.utilities')}
        alwaysVisibleFilters={<FinanceDateFilters
          fromDate={filterFromDate}
          toDate={filterToDate}
          onFromDateChange={(value) => { setFilterFromDate(value); setSelectedExpenseIds([]) }}
          onToDateChange={(value) => { setFilterToDate(value); setSelectedExpenseIds([]) }}
          locale={locale}
          fromLabel={t('dashboard.filterFrom')}
          toLabel={t('dashboard.filterTo')}
          presetLabel={t('dashboard.periodPreset')}
          presetLabels={{ thisMonth: t('dashboard.periodThisMonth'), lastMonth: t('dashboard.periodLastMonth'), thisYear: t('dashboard.periodThisYear'), all: t('dashboard.periodAllTime'), custom: t('dashboard.periodCustom') }}
          invalidRangeLabel={t('finance.invalidDateRange')}
        />}
        primaryAction={expenses.length > 0 ? <Button variant="outline" onClick={handlePrint} size="sm">{selectedExpenseIds.length > 0 ? `${t('common.print')} · ${t('finance.selectedCount').replace('{count}', String(printableExpenses.length))}` : t('common.print')}</Button> : undefined}
        filters={expenses.length > 0 ? <>
          <FinanceSearchInput value={searchQuery} onChange={(value) => { setSearchQuery(value); setSelectedExpenseIds([]) }} label={t('finance.search')} placeholder={t('finance.searchPlaceholder')} />
          <AppSelect value={groupReportsByMonth ? 'month' : 'default'} onChange={(value) => setGroupReportsByMonth(value === 'month')} options={[{ value: 'default', label: t('common.noMonthGrouping') }, { value: 'month', label: t('common.groupByMonth') }]} ariaLabel={t('common.groupByMonth')} className="w-full lg:w-48" />
          <AppSelect value={categoryFilter} onChange={(value) => { setCategoryFilter(value); setSelectedExpenseIds([]) }} options={[{ value: '', label: t('transactions.allCategories') }, ...availableExpenseCategories.map((category) => ({ value: category, label: formatCategoryLabel(category, t) }))]} ariaLabel={t('common.category')} className="w-full lg:w-48" />
        </> : undefined}
        sortingLabel={t('common.sortBy')}
        sorting={expenses.length > 0 ? <>
          <AppSelect value={sortBy} onChange={(value) => setSortBy(value as 'date' | 'amount' | 'title')} options={[{ value: 'date', label: t('common.sortDate') }, { value: 'amount', label: t('common.sortAmount') }, { value: 'title', label: t('common.sortTitle') }]} ariaLabel={t('common.sortBy')} className="w-full lg:w-36" />
          <AppSelect value={sortDirection} onChange={(value) => setSortDirection(value as 'asc' | 'desc')} options={[{ value: 'desc', label: t('common.descending') }, { value: 'asc', label: t('common.ascending') }]} ariaLabel={t('common.sortDirection')} className="w-full lg:w-40" />
        </> : undefined}
        utilities={<>
          <p className="w-full text-xs text-slate-600">{t('finance.exportScope')} {t('finance.printScope')}</p>
          <Button variant="outline" onClick={() => fileInputRef.current?.click()} size="sm" disabled={importing}>{importing ? t('transactions.importing') : t('common.importCsv')}</Button>
          {expenses.length > 0 && <Button variant="outline" onClick={handleExportCSV} size="sm">{t('common.exportCsv')}</Button>}
          {hasForeignCurrencySnapshots && <AppSelect value={printCurrencyMode} onChange={(value) => setPrintCurrencyMode(value as 'workspace' | 'both')} options={[{ value: 'workspace', label: t('currencySnapshot.workspaceOnly') }, { value: 'both', label: t('currencySnapshot.originalAndWorkspace') }]} ariaLabel={t('common.currency')} className="w-full sm:w-56" />}
        </>}
      />

      <div className="print-area print-compact print-report hidden">
        <div className="mb-2 flex items-start gap-3">
          {companyLogo ? (
            <img src={companyLogo} alt={currentCompany.name} className="h-12 w-12 object-contain" />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-md bg-slate-100 text-lg font-semibold text-slate-600">
              {currentCompany.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="text-xl font-semibold">{currentCompany.name}</h1>
            <p className="text-sm text-slate-600">{t('expenses.report')}</p>
            <p className="text-xs text-slate-600">{t('common.workspaceType')}: {currentCompany.type}</p>
            <p className="text-xs text-slate-600">{t('common.generated')}: {new Date().toLocaleString(intlLocale)}</p>
            <p className="text-xs text-slate-600">{t('common.period')}: {filterFromDate || '...'} - {filterToDate || '...'}</p>
            <p className="text-xs text-slate-600">{t('common.filters')}: {t('common.sortBy')} {sortBy}, {t('common.sortDirection')} {sortDirection}</p>
            {companyAddress && <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{companyAddress}</p>}
          </div>
        </div>
        {printGroups.map(([groupKey, groupItems]) => (
          <section key={groupKey} className="mb-2">
            {groupReportsByMonth && <h2 className="mb-1 text-base font-semibold">{formatMonthLabel(groupKey)}</h2>}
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
                {groupItems.map((expense) => (
                  <tr key={`print-${expense.id}`}>
                    <td className="border p-2">{new Date(`${expense.date}T00:00:00`).toLocaleDateString(intlLocale)}</td>
                    <td className="border p-2">{expense.title || '-'}</td>
                    <td className="border p-2">{expense.description}</td>
                    <td className="border p-2">{formatCategoryLabel(expense.category, t)}</td>
                    <td className="border p-2 text-right">{renderPrintAmount(expense)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}

        <p className="mt-2 text-right font-semibold">
          {t('common.total')}: {formatWorkspaceTotals(printableExpenses)}
          {printableExpenses.some((expense) => normalizeCurrencyCode(expense.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && getWorkspaceAmount(expense) === null) && (
            <span className="mt-1 block text-xs font-normal text-amber-800">{t('currencySnapshot.incompleteTotal').replace('{count}', String(printableExpenses.filter((expense) => normalizeCurrencyCode(expense.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && getWorkspaceAmount(expense) === null).length))}</span>
          )}
        </p>
      </div>

      {successMessage && <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-4 text-green-800">{successMessage}</div>}
      {errorMessage && <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-red-800">{errorMessage}</div>}

      {showForm && !editingEntry && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>{editingEntry ? t('expenses.edit') : t('expenses.add')}</CardTitle>
          </CardHeader>
          <CardContent>
            {expenseDraft && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <strong>{t('offline.localDraft')}</strong>
                <span>{isOnline ? t('offline.draftRestored') : t('offline.savedLocally')}</span>
                <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => void discardExpenseDraft().then(() => {
                  setShowForm(false)
                  setFormData({ amount: '', title: '', description: '', category: '', currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD'), date: localDateInputValue() })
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
                <label className="mb-1 block text-sm font-medium">{t('expenses.titleName')}</label>
                <input type="text" list="expense-title-suggestions" value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.titlePlaceholder')} maxLength={255} required />
                <datalist id="expense-title-suggestions">{titleSuggestions.map((value) => <option key={value} value={value} />)}</datalist>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">{t('expenses.descriptionOptional')}</label>
                <input type="text" list="expense-description-suggestions" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} className="w-full rounded-md border px-3 py-2" maxLength={255} />
                <datalist id="expense-description-suggestions">{descriptionSuggestions.map((value) => <option key={value} value={value} />)}</datalist>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">{t('common.category')}</label>
                <AppSelect
                  value={formData.category}
                  onChange={(value) => setFormData({ ...formData, category: value })}
                  options={[
                    { value: '', label: t('expenses.categoryPlaceholder'), disabled: true },
                    ...categoryOptions.map((option) => ({ value: option, label: formatCategoryLabel(option, t) })),
                  ]}
                />
                {formData.category === 'Other' && (
                  <input type="text" list="expense-category-suggestions" value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} className="mt-2 w-full rounded-md border px-3 py-2" placeholder={t('expenses.otherExpenseDetails')} aria-label={t('expenses.otherExpenseDetails')} required />
                )}
                <datalist id="expense-category-suggestions">{categorySuggestions.map((value) => <option key={value} value={value} />)}</datalist>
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
              <Button type="submit" disabled={submitting}>{!isOnline ? t('offline.saveLocalDraft') : submitting ? t('common.loading') : t('expenses.save')}</Button>
              <div className="text-sm text-slate-500">
                {latestRateLoading
                  ? t('currencySnapshot.rateLoading')
                  : latestRate === null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD')
                    ? t('currencySnapshot.rateUnavailable')
                  : t('expenses.latestRate')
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

      {selectedExpenseIds.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-blue-50 px-3 py-1 text-sm">
          <span aria-live="polite">{t('finance.selectedCount').replace('{count}', String(selectedExpenseIds.length))}</span>
          <Button size="sm" onClick={handlePrint}>{t('common.print')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelectedExpenseIds([])}>{t('common.cancel')}</Button>
        </div>
      )}
      {sortedExpenses.length === 0 ? (
        <FinanceEmptyState filtered={expenses.length > 0} emptyTitle={t('expenses.noEntries')} emptyDescription={t('expenses.emptyDescription')} filteredTitle={t('finance.filteredEmptyTitle')} filteredDescription={t('finance.filteredEmptyDescription')} action={{ label: t('expenses.add'), onClick: () => { setShowForm(true); setEditingEntry(null) } }} />
      ) : (
        <div className="space-y-4">
          {displayGroups.map(([groupKey, groupItems], index) => (
            <div key={groupKey} className="space-y-4">
              {groupReportsByMonth && <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{formatMonthLabel(groupKey)}</h2>}
              <FinanceListShell selectPage={index === 0 && <FinanceSelectionBar checked={allVisibleSelected} partial={visibleExpenseIds.some(id => selectedExpenseIdSet.has(id))} onCheckedChange={toggleVisibleSelection} selectVisibleLabel={t('finance.selectVisible')} />} titleLabel={t('transactions.titleLabel')} categoryLabel={t('common.category')} dateLabel={t('common.date')} amountLabel={t('common.amount')} selectionLabel={t('transactions.select')} actionsLabel={t('finance.actions')}>
              {groupItems.map((expense) => (
            <div key={expense.id}>
              <FinanceListRow
                title={expense.title || expense.description}
                description={expense.title ? expense.description : undefined}
                category={formatCategoryLabel(expense.category, t)}
                date={new Date(`${expense.date}T00:00:00`).toLocaleDateString(intlLocale)}
                amount={getWorkspaceAmount(expense) === null
                  ? formatCurrency(Number(expense.amount), expense.currency)
                  : formatCurrency(getWorkspaceAmount(expense)!, expense.workspace_currency ?? currentCompany.currency ?? 'USD')}
                conversionStatus={normalizeCurrencyCode(expense.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && getWorkspaceAmount(expense) === null
                  ? { label: t('currencySnapshot.noSnapshotShort'), detail: t('currencySnapshot.noSnapshot') }
                  : undefined}
                amountDetail={normalizeCurrencyCode(expense.currency) !== normalizeCurrencyCode(expense.workspace_currency ?? currentCompany.currency ?? 'USD') && getWorkspaceAmount(expense) !== null
                  ? formatCurrency(Number(expense.amount), expense.currency, intlLocale)
                  : undefined}
                conversionRate={normalizeCurrencyCode(expense.currency) !== normalizeCurrencyCode(expense.workspace_currency ?? currentCompany.currency ?? 'USD') && getWorkspaceAmount(expense) !== null
                  ? { rate: expense.exchange_rate, source: expense.exchange_rate_source, rateDate: expense.exchange_rate_date, fromCurrency: normalizeCurrencyCode(expense.currency), toCurrency: normalizeCurrencyCode(expense.workspace_currency ?? currentCompany.currency), locale: intlLocale, label: t('currencySnapshot.rate') }
                  : undefined}
                actions={<FinanceRowActions title={expense.title || expense.description} onEdit={() => handleEdit(expense)}
                  onDuplicate={() => void handleDuplicate(expense)} onDelete={() => setDeleteId(expense.id)} transactions />}
                selection={<label className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-md hover:bg-blue-50"><input type="checkbox" checked={selectedExpenseIdSet.has(expense.id)} onChange={(event) => toggleExpenseSelection(expense.id, event.target.checked)} className="size-4 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2" /><span className="sr-only">{t('transactions.select')} {expense.title || expense.description}</span></label>}
              />
            {editingEntry?.id === expense.id && (
              <Card className="border-primary/30 bg-slate-50">
                <CardContent className="p-4">
                  <form onSubmit={handleSubmit} className="grid gap-3 md:grid-cols-5">
                    <FinanceAuditTimes record={editingEntry} locale={intlLocale} />
                    <input type="text" inputMode="decimal" value={formData.amount} onChange={(event) => setFormData({ ...formData, amount: event.target.value })} className="rounded-md border px-3 py-2" placeholder={t('transactions.amountPlaceholder')} aria-label={t('common.amount')} required />
                    <input list="expense-title-suggestions" value={formData.title} onChange={(event) => setFormData({ ...formData, title: event.target.value })} className="rounded-md border px-3 py-2" placeholder={t('transactions.titlePlaceholder')} aria-label={t('expenses.titleName')} maxLength={255} required />
                    <input list="expense-description-suggestions" value={formData.description} onChange={(event) => setFormData({ ...formData, description: event.target.value })} className="rounded-md border px-3 py-2" aria-label={t('expenses.descriptionOptional')} maxLength={255} />
                    <input list="expense-category-suggestions" value={formData.category} onChange={(event) => setFormData({ ...formData, category: event.target.value })} className="rounded-md border px-3 py-2" aria-label={t('common.category')} required />
                    <input type="date" value={formData.date} onChange={(event) => setFormData({ ...formData, date: event.target.value })} className="rounded-md border px-3 py-2" aria-label={t('common.date')} required />
                    <div className="flex gap-2">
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
          <FinancePagination page={financePage.page} totalPages={totalPages} totalItems={sortedExpenses.length} label={t('finance.pagination')} previousLabel={t('finance.previous')} nextLabel={t('finance.next')} onPageChange={setPage} pageSize={pageSize} pageSizeLabel={t('finance.pageSize')} onPageSizeChange={(value) => { setPageSize(value); setPage(1) }} />
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleteId)}
        title={t('common.confirmDelete')}
        description={t('expenses.deleteConfirm')}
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
    </PageContainer>
  )
}
