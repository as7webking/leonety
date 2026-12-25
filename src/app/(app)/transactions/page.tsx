'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { TransactionDates, TransactionMenu } from '@/components/finance/transaction-controls'
import { trapFocusWithin } from '@/lib/dialog-focus'
import { ArrowDownUp, ArrowRightLeft, Download, Upload, RotateCcw, ArrowDown, ArrowDownCircle, ArrowUp, ArrowUpCircle, Building2, Copy, GripVertical, Printer, Plus } from 'lucide-react'
import { FinanceEmptyState, FinanceListRow, FinanceListShell, FinancePagination, FinanceSearchInput, FinanceSelectionBar, FinanceToolbar, EmptyState, LoadingSkeleton, PageContainer, PageHeader } from '@/components'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AppSelect } from '@/components/app-select'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { formatCategoryLabel } from '@/lib/category-labels'
import { loadCompanyBranding } from '@/lib/company-branding'
import { currencyOptions, isSupportedCurrency, normalizeCurrencyCode } from '@/lib/currency'
import { useCurrencyFormat } from '@/contexts/currency-format-context'
import { fetchLatestExchangeRate } from '@/lib/exchange-rates-client'
import { createHistoricalTransactionFxSnapshot, getMoneyConversionPreview } from '@/lib/transaction-fx'
import { insertFinanceCsv } from '@/lib/finance-csv-import'
import { parseCsv } from '@/lib/csv'
import { createClient } from '@/lib/supabase-client'
import { getIntlLocale } from '@/lib/i18n-shared'
import { filterFinanceRecordsByDate, isValidOptionalDateRange, matchesFinanceSearch, normalizeFinancePageSize, paginateFinanceRecords } from '@/lib/finance-ui'
import { buildKassenbuch, getKassenbuchText, isFullCalendarMonthSelected } from '@/lib/kassenbuch'
import { getCsvColumnIndex, normalizeCsvHeader, parseLocalizedAmount, parseTransactionDate, validateSignedAmountInput } from '@/lib/transaction-utils'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import { getAppDataMemory, getAppViewMemory, setAppDataMemory, setAppViewMemory } from '@/lib/app-navigation-memory'
import { mergeTransactionsByDate, orderTransactions, type TransactionDayOrder, type TransactionGroupOrder, type TransactionOrder } from '@/lib/transaction-ordering'
import { buildKassenbuchPresentation, getKassenbuchDays, kassenbuchTransactionKey, type KassenbuchPrintOrder } from '@/lib/kassenbuch-presentation'
import { useKassenbuchCustomOrder, useKassenbuchPrintOrderPreference } from '@/hooks/use-kassenbuch-print-order'

interface TransactionRow {
  id: string
  type: 'income' | 'expense'
  date: string
  title: string | null
  description: string | null
  category: string | null
  amount: number
  currency: string
  note: string | null
  reference: string | null
  payment_method: string | null
  invoice_id: string | null
  created_at: string | null
  cash_amount: number | null
  workspace_amount?: number | string | null
  workspace_currency?: string | null
  exchange_rate?: number | string | null
  exchange_rate_source?: string | null
  exchange_rate_at?: string | null
  exchange_rate_date?: string | null
}

interface SupabaseTransactionRow {
  id: string
  date: string
  title?: string | null
  description: string | null
  category: string | null
  amount: number | string
  currency: string
  note?: string | null
  reference?: string | null
  payment_method?: string | null
  invoice_id?: string | null
  created_at?: string | null
  workspace_amount?: number | string | null
  workspace_currency?: string | null
  exchange_rate?: number | string | null
  exchange_rate_source?: string | null
  exchange_rate_at?: string | null
  exchange_rate_date?: string | null
}

interface InvoicePaymentRow {
  invoice_id: string
  amount: number | string
  method: string
}

type PrintFormat = 'standard' | 'kassenbuch'

type BulkRenameTarget = 'all' | 'income' | 'expense'
type BulkRenameField = 'title' | 'description' | 'category'
type TransactionTable = 'incomes' | 'expenses'
type TransactionQueryResult = {
  data: SupabaseTransactionRow[] | null
  error: { code?: string; message?: string } | null
}

interface TransactionsMemory {
  transactions: TransactionRow[]
}

interface TransactionsViewMemory {
  searchQuery: string
  page: number
  pageSize?: number
  sortOrder: TransactionOrder
  sortBy?: 'date' | 'amount'
  sortDirection?: 'asc' | 'desc'
  groupOrder: TransactionGroupOrder
  dayOrder: TransactionDayOrder
  typeFilter: 'all' | 'income' | 'expense'
  categoryFilter: string
  listFrom?: string
  listTo?: string
  printFromDate: string
  printToDate: string
}

function isMissingOptionalColumn(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(error && ['42703', 'PGRST204', 'PGRST205'].includes(error.code ?? ''))
}

function stripTitle<T extends Record<string, unknown>>(payload: T) {
  const next = { ...payload }
  delete next.title
  return next
}

function readCanonicalDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(year, month - 1, day)
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day ? value : ''
}

export default function TransactionsPage() {
  const { format: formatCurrency } = useCurrencyFormat()
  const router = useRouter()
  const queryState = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search)
  const [supabase] = useState(() => createClient())
  const { currentCompany, loading: companyLoading } = useCompany()
  const currentWorkspaceIdRef = useRef<string | null>(currentCompany?.id ?? null)
  currentWorkspaceIdRef.current = currentCompany?.id ?? null
  const displayedWorkspaceIdRef = useRef<string | null>(currentCompany?.id ?? null)
  const transactionLoadControllerRef = useRef<AbortController | null>(null)
  const { locale, t } = useI18n()
  const intlLocale = getIntlLocale(locale)
  const dataMemoryKey = currentCompany ? `transactions:${currentCompany.id}` : ''
  const viewMemoryKey = currentCompany ? `transactions-view:${currentCompany.id}` : ''
  const initialDataMemory = dataMemoryKey ? getAppDataMemory<TransactionsMemory>(dataMemoryKey) : undefined
  const initialViewMemory = viewMemoryKey ? getAppViewMemory<TransactionsViewMemory>(viewMemoryKey) : undefined
  const [transactions, setTransactions] = useState<TransactionRow[]>(() => initialDataMemory?.value.transactions ?? [])
  const [loading, setLoading] = useState(() => !initialDataMemory)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [message, setMessage] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [showBulkRename, setShowBulkRename] = useState(false)
  const [importing, setImporting] = useState(false)
  const [selectedTransactions, setSelectedTransactions] = useState<string[]>([])
  const [searchQuery, setSearchQuery] = useState(() => queryState?.get('txSearch') ?? initialViewMemory?.searchQuery ?? '')
  const [page, setPage] = useState(() => Math.max(1, Number(queryState?.get('txPage')) || initialViewMemory?.page || 1))
  const [pageSize, setPageSize] = useState(() => normalizeFinancePageSize(queryState?.get('txPageSize') ?? initialViewMemory?.pageSize))
  const [bulkEdit, setBulkEdit] = useState({
    category: { enabled: false, value: '' },
    date: { enabled: false, value: '' },
    payment_method: { enabled: false, value: '' },
    note: { enabled: false, value: '' },
  })
  const [sortOrder, setSortOrder] = useState<TransactionOrder>(() => (['date-desc', 'date-asc', 'amount-desc', 'amount-asc', 'title-asc', 'title-desc'].includes(queryState?.get('txSort') ?? '')
    ? queryState?.get('txSort') as TransactionOrder
    : initialViewMemory?.sortOrder) ?? (
    initialViewMemory?.sortBy === 'amount'
      ? initialViewMemory.sortDirection === 'asc' ? 'amount-asc' : 'amount-desc'
      : initialViewMemory?.sortDirection === 'asc' ? 'date-asc' : 'date-desc'
  ))
  const [groupOrder, setGroupOrder] = useState<TransactionGroupOrder>(() => queryState?.get('txGroup') === 'income-first' || queryState?.get('txGroup') === 'expenses-first' ? queryState.get('txGroup') as TransactionGroupOrder : initialViewMemory?.groupOrder ?? 'chronological')
  const [dayOrder, setDayOrder] = useState<TransactionDayOrder>(() => queryState?.get('txDay') === 'income-first' || queryState?.get('txDay') === 'expenses-first' ? queryState.get('txDay') as TransactionDayOrder : initialViewMemory?.dayOrder ?? 'chronological')
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>(() => queryState?.get('txType') === 'income' || queryState?.get('txType') === 'expense' ? queryState.get('txType') as 'income' | 'expense' : initialViewMemory?.typeFilter ?? 'all')
  const [categoryFilter, setCategoryFilter] = useState(() => queryState?.get('txCategory') ?? initialViewMemory?.categoryFilter ?? '')
  const [listFrom, setListFrom] = useState(() => readCanonicalDate(queryState?.get('txListFrom') ?? null) || initialViewMemory?.listFrom || '')
  const [listTo, setListTo] = useState(() => readCanonicalDate(queryState?.get('txListTo') ?? null) || initialViewMemory?.listTo || '')
  const [exportOpen, setExportOpen] = useState(false)
  const originalDates = useRef({ from: '', to: '' })
  const [useList, setUseList] = useState(false)
  const [printFromDate, setPrintFromDate] = useState(() => {
    const queryDate = readCanonicalDate(queryState?.get('txFrom') ?? null)
    if (queryDate) return queryDate
    if (initialViewMemory?.printFromDate) return initialViewMemory.printFromDate
    const date = new Date()
    date.setDate(1)
    return date.toISOString().split('T')[0]
  })
  const [printToDate, setPrintToDate] = useState(() => {
    const queryDate = readCanonicalDate(queryState?.get('txTo') ?? null)
    if (queryDate) return queryDate
    return initialViewMemory?.printToDate ?? new Date().toISOString().split('T')[0]
  })
  const [includeOpeningBalance, setIncludeOpeningBalance] = useState(false)
  const [printFormatDialogOpen, setPrintFormatDialogOpen] = useState(false)
  const [selectedPrintFormat, setSelectedPrintFormat] = useState<PrintFormat>('standard')
  const [printCurrencyMode, setPrintCurrencyMode] = useState<'workspace' | 'both'>('workspace')
  const [activePrintFormat, setActivePrintFormat] = useState<PrintFormat>('standard')
  const [showKassenbuchMonthEndBalance, setShowKassenbuchMonthEndBalance] = useState(false)
  const [showKassenbuchPageNumbers, setShowKassenbuchPageNumbers] = useState(false)
  const [kassenbuchPrintOrder, setKassenbuchPrintOrder] = useKassenbuchPrintOrderPreference()
  const [kassenbuchCustomOrder, setKassenbuchCustomOrder] = useKassenbuchCustomOrder(currentCompany?.id)
  const [companyLogo, setCompanyLogo] = useState('')
  const [companyAddress, setCompanyAddress] = useState('')
  const [formData, setFormData] = useState({
    type: 'income' as 'income' | 'expense',
    amount: '',
    title: '',
    description: '',
    category: '',
    date: new Date().toISOString().split('T')[0],
    currency: 'USD',
  })
  const [latestRate, setLatestRate] = useState<string | null>(null)
  const [latestRateLoading, setLatestRateLoading] = useState(false)
  const [bulkRename, setBulkRename] = useState({
    target: 'income' as BulkRenameTarget,
    field: 'description' as BulkRenameField,
    from: '',
    to: '',
  })
  const [selectedBulkRenameIds, setSelectedBulkRenameIds] = useState<string[]>([])
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const reportOpen = printFormatDialogOpen || exportOpen
  const reportRef = useRef<HTMLElement>(null)
  useBodyScrollLock(reportOpen)
  function closeReport() {
    setPrintFormatDialogOpen(false)
    setExportOpen(false)
  }
  useEffect(() => {
    if (!reportOpen) return
    const previous = document.activeElement
    reportRef.current?.focus()
    return () => { if (previous instanceof HTMLElement) previous.focus() }
  }, [reportOpen])
  useEffect(() => {
    if (!selectedTransactions.length) setShowBulkRename(false)
  }, [selectedTransactions.length])
  const conversionPreview = getMoneyConversionPreview(formData.amount, latestRate, currentCompany?.currency ?? 'USD')

  useLayoutEffect(() => {
    const workspaceId = currentCompany?.id ?? null
    if (displayedWorkspaceIdRef.current === workspaceId) return
    displayedWorkspaceIdRef.current = workspaceId
    setTransactions([])
    setSelectedTransactions([])
    setLoading(Boolean(workspaceId))
    setRefreshing(false)
    setErrorMessage('')
    setMessage('')
  }, [currentCompany?.id])

  useEffect(() => {
    if (!currentCompany) return
    const from = normalizeCurrencyCode(formData.currency)
    const to = normalizeCurrencyCode(currentCompany.currency ?? 'USD')
    let cancelled = false
    if (from === to) {
      setLatestRate('1')
      return
    }

    setLatestRate(null)
    setLatestRateLoading(true)
    void fetchLatestExchangeRate(from, to)
      .then((quote) => { if (!cancelled) setLatestRate(quote.rate) })
      .catch(() => { if (!cancelled) setLatestRate(null) })
      .finally(() => { if (!cancelled) setLatestRateLoading(false) })

    return () => { cancelled = true }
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

  const loadTransactions = useCallback(async () => {
    if (!currentCompany) {
      transactionLoadControllerRef.current?.abort()
      transactionLoadControllerRef.current = null
      setLoading(false)
      return
    }

    transactionLoadControllerRef.current?.abort()
    const controller = new AbortController()
    const workspaceId = currentCompany.id
    transactionLoadControllerRef.current = controller

    const memoryKey = `transactions:${currentCompany.id}`
    const cached = getAppDataMemory<TransactionsMemory>(memoryKey)
    try {
      if (cached) {
        setTransactions(cached.value.transactions)
        setLoading(false)
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setErrorMessage('')
      setFormData((prev) => ({ ...prev, currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD') }))

      const queryTransactions = async (table: TransactionTable, includeTitle: boolean, includeAccounting: boolean, includeSnapshot = true): Promise<TransactionQueryResult> => {
        const snapshotColumns = includeSnapshot
          ? ', workspace_amount, workspace_currency, exchange_rate, exchange_rate_source, exchange_rate_at, exchange_rate_date'
          : ''
        const columns = includeAccounting
          ? `id, date, title, description, category, amount, currency, note, reference, payment_method, invoice_id, created_at${snapshotColumns}`
          : includeTitle ? `id, date, title, description, category, amount, currency, created_at${snapshotColumns}` : `id, date, description, category, amount, currency, created_at${snapshotColumns}`
        return await supabase
          .from(table)
          .select(columns)
          .eq('company_id', currentCompany.id)
          .order('date', { ascending: false })
          .abortSignal(controller.signal) as TransactionQueryResult
      }

      let [incomeRes, expenseRes] = await Promise.all([
        queryTransactions('incomes', true, true),
        queryTransactions('expenses', true, true),
      ])

      if (isMissingOptionalColumn(incomeRes.error) || isMissingOptionalColumn(expenseRes.error)) {
        ;[incomeRes, expenseRes] = await Promise.all([
          queryTransactions('incomes', true, true, false),
          queryTransactions('expenses', true, true, false),
        ])
      }
      if (isMissingOptionalColumn(incomeRes.error) || isMissingOptionalColumn(expenseRes.error)) {
        ;[incomeRes, expenseRes] = await Promise.all([
          queryTransactions('incomes', false, false, false),
          queryTransactions('expenses', false, false, false),
        ])
      }

      if (controller.signal.aborted || currentWorkspaceIdRef.current !== workspaceId || transactionLoadControllerRef.current !== controller) return

      if (incomeRes.error) throw incomeRes.error
      if (expenseRes.error) throw expenseRes.error

      const incomeTransactions: TransactionRow[] = ((incomeRes.data ?? []) as SupabaseTransactionRow[]).map((item) => ({
        ...item,
        type: 'income' as const,
        title: item.title ?? null,
        note: item.note ?? null,
        reference: item.reference ?? null,
        payment_method: item.payment_method ?? null,
        invoice_id: item.invoice_id ?? null,
        created_at: item.created_at ?? null,
        cash_amount: null,
        amount: Number(item.amount),
      }))
      const expenseTransactions: TransactionRow[] = ((expenseRes.data ?? []) as SupabaseTransactionRow[]).map((item) => ({
        ...item,
        type: 'expense' as const,
        title: item.title ?? null,
        note: item.note ?? null,
        reference: item.reference ?? null,
        payment_method: item.payment_method ?? null,
        invoice_id: item.invoice_id ?? null,
        created_at: item.created_at ?? null,
        cash_amount: null,
        amount: Number(item.amount),
      }))
      const nextTransactions = mergeTransactionsByDate(incomeTransactions, expenseTransactions)

      const invoiceIds = Array.from(new Set(nextTransactions.flatMap((transaction) => (
        transaction.invoice_id ? [transaction.invoice_id] : []
      ))))
      const paymentRows: InvoicePaymentRow[] = []

      for (let index = 0; index < invoiceIds.length; index += 100) {
        const { data, error } = await supabase
          .from('invoice_payments')
          .select('invoice_id, amount, method')
          .in('invoice_id', invoiceIds.slice(index, index + 100))
          .abortSignal(controller.signal)

        if (controller.signal.aborted || currentWorkspaceIdRef.current !== workspaceId || transactionLoadControllerRef.current !== controller) return
        if (error) break
        paymentRows.push(...((data ?? []) as InvoicePaymentRow[]))
      }

      const invoicesWithAllocations = new Set(paymentRows.map((payment) => payment.invoice_id))
      const invoiceCashAmounts = paymentRows.reduce<Record<string, number>>((totals, payment) => {
        if (payment.method === 'cash') {
          totals[payment.invoice_id] = (totals[payment.invoice_id] ?? 0) + Number(payment.amount)
        }
        return totals
      }, {})

      for (const transaction of nextTransactions) {
        if (transaction.invoice_id && invoicesWithAllocations.has(transaction.invoice_id)) {
          transaction.cash_amount = invoiceCashAmounts[transaction.invoice_id] ?? 0
        }
      }

      setAppDataMemory<TransactionsMemory>(memoryKey, { transactions: nextTransactions })
      setTransactions(nextTransactions)
    } catch (error) {
      if (!controller.signal.aborted && currentWorkspaceIdRef.current === workspaceId && transactionLoadControllerRef.current === controller) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to load transactions')
      }
    } finally {
      if (!controller.signal.aborted && transactionLoadControllerRef.current === controller && currentWorkspaceIdRef.current === workspaceId) {
        transactionLoadControllerRef.current = null
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [currentCompany, supabase])

  useEffect(() => {
    void loadTransactions()
    return () => transactionLoadControllerRef.current?.abort()
  }, [loadTransactions])

  useEffect(() => {
    if (!currentCompany) return
    setAppViewMemory<TransactionsViewMemory>(`transactions-view:${currentCompany.id}`, {
      searchQuery,
      page,
      pageSize,
      sortOrder,
      groupOrder,
      dayOrder,
      typeFilter,
      categoryFilter,
      listFrom, listTo,
      printFromDate,
      printToDate,
    })
  }, [currentCompany, page, pageSize, listFrom, listTo, printFromDate, printToDate, searchQuery, sortOrder, groupOrder, dayOrder, typeFilter, categoryFilter])

  useEffect(() => {
    const url = new URL(window.location.href)
    const values: Record<string, string> = {
      txSearch: searchQuery,
      txPage: String(page),
      txPageSize: String(pageSize),
      txSort: sortOrder,
      txGroup: groupOrder,
      txDay: dayOrder,
      txType: typeFilter,
      txCategory: categoryFilter,
      txListFrom: listFrom,
      txListTo: listTo,
      txFrom: printFromDate,
      txTo: printToDate,
    }
    for (const [key, value] of Object.entries(values)) {
      if (value && !(key === 'txPage' && value === '1') && !(key === 'txPageSize' && value === '25') && !(key === 'txGroup' && value === 'chronological') && !(key === 'txDay' && value === 'chronological') && !(key === 'txType' && value === 'all')) {
        url.searchParams.set(key, value)
      } else {
        url.searchParams.delete(key)
      }
    }
    window.history.replaceState(window.history.state, '', url)
  }, [page, pageSize, listFrom, listTo, searchQuery, sortOrder, groupOrder, dayOrder, typeFilter, categoryFilter, printFromDate, printToDate])

  useEffect(() => {
    if (!currentCompany) return
    const branding = loadCompanyBranding(currentCompany.id)
    setCompanyLogo(branding.logo)
    setCompanyAddress(branding.address)
  }, [currentCompany])

  useEffect(() => {
    const savedValue = window.localStorage.getItem('leonety-print-opening-balance')
    setIncludeOpeningBalance(savedValue === 'true')
  }, [])

  const handleOpeningBalanceChange = (checked: boolean) => {
    setIncludeOpeningBalance(checked)
    window.localStorage.setItem('leonety-print-opening-balance', String(checked))
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setMessage('')
    setErrorMessage('')

    if (!currentCompany) {
      setErrorMessage(t('common.noWorkspaceSelected'))
      return
    }

    if (!formData.description.trim()) {
      setErrorMessage(t('transactions.descriptionRequired'))
      return
    }

    let amount = 0
    try {
      amount = validateSignedAmountInput(formData.amount, {
        required: t('transactions.amountRequired'),
        invalid: t('transactions.amountInvalid'),
        nonZero: t('transactions.amountNonZero'),
      })
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t('transactions.amountInvalid'))
      return
    }

    const table = formData.type === 'income' ? 'incomes' : 'expenses'
    const fxResult = await createHistoricalTransactionFxSnapshot(amount, formData.currency, currentCompany.currency ?? 'USD', formData.date)
    const fxSnapshot = fxResult.snapshot
    const payload = {
      company_id: currentCompany.id,
      amount,
      title: formData.title.trim() || null,
      description: formData.description.trim(),
      category: formData.category.trim() || 'Other',
      date: formData.date,
      currency: normalizeCurrencyCode(formData.currency),
      ...fxSnapshot,
    }

    let { error } = await supabase.from(table).insert(payload)
    if (isMissingOptionalColumn(error)) {
      const fallback = await supabase.from(table).insert(stripTitle(payload))
      error = fallback.error
    }

    if (error) {
      setErrorMessage(isMissingOptionalColumn(error)
        ? t('currencySnapshot.migrationRequired')
        : error.message)
      return
    }

    setMessage(`${t('transactions.created')}${fxResult.verified ? '' : ` ${t('currencySnapshot.historicalUnavailable')}`}`)
    setShowForm(false)
    setFormData({
      type: 'income',
      amount: '',
      title: '',
      description: '',
      category: '',
      date: new Date().toISOString().split('T')[0],
      currency: normalizeCurrencyCode(currentCompany.currency ?? 'USD'),
    })
    await loadTransactions()
  }

  const handleCopyTransaction = (transaction: TransactionRow) => {
    if (!currentCompany) return
    setMessage('')
    setErrorMessage('')
    setFormData({
      type: transaction.type,
      amount: String(transaction.amount),
      title: transaction.title ?? '',
      description: transaction.description ?? '',
      category: transaction.category ?? '',
      date: transaction.date,
      currency: normalizeCurrencyCode(transaction.currency),
    })
    setShowForm(true)
    setMessage(t('transactions.copyReady'))
  }

  const handleImportCSV = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file || !currentCompany) return

    setImporting(true)
    setMessage('')
    setErrorMessage('')

    try {
      const rows = parseCsv(await file.text())
      if (rows.length < 2) {
        throw new Error(t('transactions.importEmpty'))
      }

      const header = rows[0].map(normalizeCsvHeader)
      const typeIndex = getCsvColumnIndex(header, ['type'])
      const dateIndex = getCsvColumnIndex(header, ['date'])
      const descriptionIndex = getCsvColumnIndex(header, ['description', 'name', 'title'])
      const titleIndex = getCsvColumnIndex(header, ['title'])
      const categoryIndex = getCsvColumnIndex(header, ['category'])
      const amountIndex = getCsvColumnIndex(header, ['amount'])
      const currencyIndex = getCsvColumnIndex(header, ['currency'])

      if ([typeIndex, dateIndex, descriptionIndex, categoryIndex, amountIndex, currencyIndex].some((index) => index === -1)) {
        throw new Error(t('transactions.importMixedMissingColumns'))
      }

      const existingKeys = new Set(transactions.map((transaction) => [
        transaction.type,
        transaction.date,
        Number(transaction.amount).toFixed(2),
        (transaction.description ?? '').trim().toLowerCase(),
        (transaction.category ?? '').trim().toLowerCase(),
        normalizeCurrencyCode(transaction.currency),
      ].join('|')))
      const payloads = {
        income: [] as Array<Record<string, unknown>>,
        expense: [] as Array<Record<string, unknown>>,
      }
      let skippedDuplicates = 0

      for (const [index, columns] of rows.slice(1).entries()) {
        const rowNumber = index + 2
        const rawType = (columns[typeIndex] ?? '').trim().toLowerCase()
        const type = rawType === 'income' || rawType === t('income.title').toLowerCase()
          ? 'income'
          : rawType === 'expense' || rawType === t('expenses.title').toLowerCase()
            ? 'expense'
            : null
        const date = parseTransactionDate(columns[dateIndex] ?? '')
        const description = columns[descriptionIndex]?.trim() ?? ''
        const title = titleIndex >= 0 ? columns[titleIndex]?.trim() ?? '' : ''
        const category = columns[categoryIndex]?.trim() ?? ''
        const amount = parseLocalizedAmount(columns[amountIndex] ?? '')
        const currency = normalizeCurrencyCode(columns[currencyIndex] || currentCompany.currency || 'USD')

        if (!type) throw new Error(t('transactions.importRowTypeInvalid').replace('{row}', String(rowNumber)))
        if (!date) throw new Error(t('transactions.importRowInvalidDate').replace('{row}', String(rowNumber)))
        if (!description) throw new Error(t('transactions.importRowDescriptionRequired').replace('{row}', String(rowNumber)))
        if (!category) throw new Error(t('transactions.importRowCategoryRequired').replace('{row}', String(rowNumber)))
        if (!Number.isFinite(amount)) throw new Error(t('transactions.importRowAmountInvalid').replace('{row}', String(rowNumber)))
        if (amount === 0) throw new Error(t('transactions.importRowAmountNonZero').replace('{row}', String(rowNumber)))
        if (!isSupportedCurrency(currency)) throw new Error(t('transactions.importRowUnsupportedCurrency').replace('{row}', String(rowNumber)))

        const key = [type, date, Number(amount).toFixed(2), description.toLowerCase(), category.toLowerCase(), currency].join('|')
        if (existingKeys.has(key)) {
          skippedDuplicates += 1
          continue
        }

        existingKeys.add(key)
        const { snapshot: fxSnapshot } = await createHistoricalTransactionFxSnapshot(Number(amount.toFixed(2)), currency, currentCompany.currency ?? 'USD', date)
        payloads[type].push({
          company_id: currentCompany.id,
          date,
          title: title || description,
          description,
          category,
          amount: Number(amount.toFixed(2)),
          currency,
          ...fxSnapshot,
        })
      }

      if (payloads.income.length > 0) {
        let { error } = await insertFinanceCsv(payloads.income, values => supabase.from('incomes').insert(values))
        if (isMissingOptionalColumn(error)) {
          const fallback = await insertFinanceCsv(payloads.income.map(stripTitle), values => supabase.from('incomes').insert(values))
          error = fallback.error
        }
        if (error) throw error
      }

      if (payloads.expense.length > 0) {
        let { error } = await insertFinanceCsv(payloads.expense, values => supabase.from('expenses').insert(values))
        if (isMissingOptionalColumn(error)) {
          const fallback = await insertFinanceCsv(payloads.expense.map(stripTitle), values => supabase.from('expenses').insert(values))
          error = fallback.error
        }
        if (error) throw error
      }

      const unavailableCount = [...payloads.income, ...payloads.expense].filter((item) => item.workspace_amount === null).length
      const importedMessage = t('transactions.importedRowsWithSkipped')
        .replace('{count}', String(payloads.income.length + payloads.expense.length))
        .replace('{skipped}', String(skippedDuplicates))
      setMessage(`${importedMessage}${unavailableCount > 0 ? ` ${t('currencySnapshot.unverifiedCount').replace('{count}', String(unavailableCount))}` : ''}`)
      await loadTransactions()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t('transactions.importFailed'))
    } finally {
      setImporting(false)
      event.target.value = ''
    }
  }

  const handleBulkRename = async (event: React.FormEvent) => {
    event.preventDefault()
    setMessage('')
    setErrorMessage('')

    if (!currentCompany) {
      setErrorMessage('Create or select a workspace first.')
      return
    }

    const fromValue = bulkRename.from.trim()
    const toValue = bulkRename.to.trim()

    if (!fromValue || !toValue) {
      setErrorMessage(t('transactions.bulkRenameRequired'))
      return
    }

    const selectedMatches = bulkRenameMatches.filter((transaction) =>
      selectedBulkRenameIds.includes(`${transaction.type}:${transaction.id}`)
    )

    if (selectedMatches.length === 0) {
      setErrorMessage(t('transactions.bulkRenameSelectRequired'))
      return
    }

    const tables = [
      {
        table: 'incomes',
        ids: selectedMatches.filter((transaction) => transaction.type === 'income').map((transaction) => transaction.id),
      },
      {
        table: 'expenses',
        ids: selectedMatches.filter((transaction) => transaction.type === 'expense').map((transaction) => transaction.id),
      },
    ]
    let updatedCount = 0

    for (const { table, ids } of tables) {
      if (ids.length === 0) continue

      const { error } = await supabase
        .from(table)
        .update({ [bulkRename.field]: toValue })
        .eq('company_id', currentCompany.id)
        .in('id', ids)

      if (error) {
        if (bulkRename.field === 'title' && isMissingOptionalColumn(error)) {
          setErrorMessage(t('transactions.titleMigrationRequired'))
          return
        }
        setErrorMessage(error.message)
        return
      }

      updatedCount += ids.length
    }

    setMessage(t('transactions.bulkRenameDone').replace('{count}', String(updatedCount)))
    setBulkRename((prev) => ({ ...prev, from: '', to: '' }))
    setSelectedBulkRenameIds([])
    await loadTransactions()
  }

  const getSelectionKey = (transaction: TransactionRow) => `${transaction.type}:${transaction.id}`

  const handleSelectedUpdate = async () => {
    if (!currentCompany || selectedTransactions.length === 0) return

    const payload: Record<string, string | null> = {}
    if (bulkEdit.category.enabled) payload.category = bulkEdit.category.value.trim() || null
    if (bulkEdit.date.enabled) payload.date = bulkEdit.date.value
    if (bulkEdit.payment_method.enabled) payload.payment_method = bulkEdit.payment_method.value || null
    if (bulkEdit.note.enabled) payload.note = bulkEdit.note.value.trim() || null

    if (Object.keys(payload).length === 0) {
      setErrorMessage(t('transactions.bulkChooseField'))
      return
    }
    if (bulkEdit.date.enabled && !bulkEdit.date.value) {
      setErrorMessage(t('transactions.bulkChooseField'))
      return
    }

    if (!window.confirm(t('transactions.bulkEditWarning').replace('{count}', String(selectedTransactions.length)))) return

    setErrorMessage('')
    setMessage('')
    let updatedCount = 0

    for (const type of ['income', 'expense'] as const) {
      const ids = selectedTransactions
        .filter((value) => value.startsWith(`${type}:`))
        .map((value) => value.slice(type.length + 1))

      if (ids.length === 0) continue

      const { error } = await supabase
        .from(type === 'income' ? 'incomes' : 'expenses')
        .update(payload)
        .eq('company_id', currentCompany.id)
        .in('id', ids)

      if (error) {
        if (isMissingOptionalColumn(error)) {
          setErrorMessage(t('transactions.bulkMigrationRequired'))
          return
        }
        setErrorMessage(error.message)
        return
      }

      updatedCount += ids.length
    }

    setMessage(t('transactions.bulkSelectedDone').replace('{count}', String(updatedCount)))
    setSelectedTransactions([])
    setBulkEdit({
      category: { enabled: false, value: '' },
      date: { enabled: false, value: '' },
      payment_method: { enabled: false, value: '' },
      note: { enabled: false, value: '' },
    })
    await loadTransactions()
  }

  const handleEksExport = () => {
    setExportOpen(false)
    const currentCurrency = normalizeCurrencyCode(currentCompany?.currency ?? 'EUR')
    const rowsWithWorkspaceAmount = printableTransactions.map((transaction) => {
      const originalCurrency = normalizeCurrencyCode(transaction.currency)
      if (originalCurrency === currentCurrency) return { transaction, amount: transaction.amount }
      if (transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
        && normalizeCurrencyCode(transaction.workspace_currency) === currentCurrency) {
        return { transaction, amount: Number(transaction.workspace_amount) }
      }
      return { transaction, amount: null }
    })
    const missingSnapshotCount = rowsWithWorkspaceAmount.filter((row) => row.amount === null).length
    if (missingSnapshotCount > 0) {
      setErrorMessage(t('currencySnapshot.incompleteTotal').replace('{count}', String(missingSnapshotCount)))
      return
    }
    const monthly = rowsWithWorkspaceAmount.reduce<Record<string, { income: number; expense: number }>>((acc, item) => {
      const transaction = item.transaction
      const month = transaction.date.slice(0, 7)
      const current = acc[month] ?? { income: 0, expense: 0 }
      current[transaction.type] += item.amount ?? 0
      acc[month] = current
      return acc
    }, {})

    const rows = [
      ['Monat', 'Betriebseinnahmen', 'Betriebsausgaben', 'Gewinn', 'Währung'],
      ...Object.entries(monthly)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([month, totals]) => [
          month,
          totals.income.toFixed(2).replace('.', ','),
          totals.expense.toFixed(2).replace('.', ','),
          (totals.income - totals.expense).toFixed(2).replace('.', ','),
          currentCurrency,
        ]),
    ]
    const csv = `\uFEFF${rows.map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(';')).join('\r\n')}`
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `eks-euer-${printFromDate || 'start'}-${printToDate || 'end'}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handlePrint = (format: PrintFormat) => {
    setActivePrintFormat(format)
    setPrintFormatDialogOpen(false)
    window.setTimeout(() => {
      const previousTitle = document.title
      document.title = ' '
      window.print()
      window.setTimeout(() => {
        document.title = previousTitle
      }, 500)
    }, 0)
  }

  const matchingTransactions = useMemo(() => {
    const filtered = transactions.filter((transaction) => (
      (typeFilter === 'all' || transaction.type === typeFilter)
      && (!categoryFilter || transaction.category === categoryFilter)
      && matchesFinanceSearch(searchQuery, [transaction.title, transaction.description, transaction.category, transaction.reference])
    ))
    return orderTransactions(filtered, sortOrder, groupOrder, dayOrder, intlLocale)
  }, [transactions, searchQuery, sortOrder, groupOrder, dayOrder, typeFilter, categoryFilter, intlLocale])
  const sortedTransactions = useMemo(() => filterFinanceRecordsByDate(matchingTransactions, listFrom, listTo),
    [matchingTransactions, listFrom, listTo])
  const activeFilters = Boolean(searchQuery || categoryFilter || typeFilter !== 'all' || listFrom || listTo)
  const activeOrder = sortOrder !== 'date-desc' || groupOrder !== 'chronological' || dayOrder !== 'chronological'
  const transactionCategories = useMemo(() => Array.from(new Set(
    transactions.map((transaction) => transaction.category).filter((category): category is string => Boolean(category))
  )).sort((left, right) => left.localeCompare(right, intlLocale, { sensitivity: 'base' })), [transactions, intlLocale])
  const financePage = useMemo(() => paginateFinanceRecords(sortedTransactions, page, pageSize), [page, pageSize, sortedTransactions])
  const totalPages = financePage.totalPages
  const paginatedTransactions = financePage.items
  useEffect(() => setPage((current) => Math.min(current, totalPages)), [totalPages])
  const visibleTransactionKeys = useMemo(() => paginatedTransactions.map(getSelectionKey), [paginatedTransactions])
  const selectedTransactionSet = useMemo(() => new Set(selectedTransactions), [selectedTransactions])
  const allVisibleTransactionsSelected = visibleTransactionKeys.length > 0 && visibleTransactionKeys.every((key) => selectedTransactionSet.has(key))
  const toggleVisibleTransactions = (checked: boolean) => {
    setSelectedTransactions((current) => {
      const next = new Set(current)
      visibleTransactionKeys.forEach((key) => checked ? next.add(key) : next.delete(key))
      return [...next]
    })
  }

  const bulkRenameMatches = useMemo(() => {
    const fromValue = bulkRename.from.trim()
    if (!fromValue) return []

    return transactions.filter((transaction) => {
      if (!selectedTransactionSet.has(getSelectionKey(transaction))) return false
      const matchesTarget = bulkRename.target === 'all' || transaction.type === bulkRename.target
      const fieldValue = transaction[bulkRename.field] ?? ''
      const translatedValue = bulkRename.field === 'category' ? formatCategoryLabel(transaction.category, t) : fieldValue
      return matchesTarget && (fieldValue === fromValue || translatedValue === fromValue)
    })
  }, [bulkRename.field, bulkRename.from, bulkRename.target, transactions, selectedTransactionSet, t])

  useEffect(() => {
    setSelectedBulkRenameIds(bulkRenameMatches.map((transaction) => `${transaction.type}:${transaction.id}`))
  }, [bulkRenameMatches])

  const printableTransactions = useMemo(() => {
    const source = useList ? matchingTransactions : orderTransactions(transactions, sortOrder, groupOrder, dayOrder, intlLocale)
    return filterFinanceRecordsByDate(source, printFromDate, printToDate)
  }, [useList, matchingTransactions, transactions, sortOrder, groupOrder, dayOrder, intlLocale, printFromDate, printToDate])

  const printColumns = useMemo(() => {
    const incomes = printableTransactions.filter((transaction) => transaction.type === 'income')
    const expenses = printableTransactions.filter((transaction) => transaction.type === 'expense')

    return { incomes, expenses }
  }, [printableTransactions])

  const openingTransactions = useMemo(
    () => printFromDate ? transactions.filter((transaction) => transaction.date < printFromDate) : [],
    [printFromDate, transactions]
  )

  const invalidList = !isValidOptionalDateRange(listFrom, listTo)
  const invalidReport = !isValidOptionalDateRange(printFromDate, printToDate)
  const kassenbuchCurrency = normalizeCurrencyCode(currentCompany?.currency ?? 'EUR')
  const kassenbuchPeriodTransactions = useMemo(() => transactions.filter((transaction) => {
    const afterStart = !printFromDate || transaction.date >= printFromDate
    const beforeEnd = !printToDate || transaction.date <= printToDate
    return afterStart && beforeEnd
  }), [printFromDate, printToDate, transactions])
  const cashReport = !exportOpen && selectedPrintFormat === 'kassenbuch'
  const emptyReport = (cashReport ? kassenbuchPeriodTransactions : printableTransactions).length === 0
  const kassenbuch = useMemo(() => buildKassenbuch({
    openingTransactions,
    periodTransactions: kassenbuchPeriodTransactions,
    currency: kassenbuchCurrency,
  }), [kassenbuchCurrency, kassenbuchPeriodTransactions, openingTransactions])
  const kassenbuchPresentation = useMemo(
    () => buildKassenbuchPresentation(kassenbuch, kassenbuchPrintOrder, kassenbuchCustomOrder),
    [kassenbuch, kassenbuchCustomOrder, kassenbuchPrintOrder],
  )
  const kassenbuchDays = useMemo(() => getKassenbuchDays(kassenbuch), [kassenbuch])

  const formatMinorCurrency = (minorUnits: number) => (
    formatCurrency(minorUnits / 100, kassenbuchCurrency, intlLocale)
  )
  const formatPrintDate = (date: string) => date
    ? new Date(`${date}T00:00:00`).toLocaleDateString(intlLocale)
    : '...'
  const formatPrintMonth = (monthKey: string) => new Intl.DateTimeFormat(intlLocale, {
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${monthKey}-01T00:00:00`))
  const lastKassenbuchRow = kassenbuch.rows.at(-1)
  const periodEndDate = printToDate
    || (lastKassenbuchRow?.kind === 'daily-closing'
      ? lastKassenbuchRow.date
      : lastKassenbuchRow?.transaction.date)
    || printFromDate

  const handleKassenbuchPrintOrderChange = (value: string) => {
    setKassenbuchPrintOrder(value as KassenbuchPrintOrder)
  }

  const resetKassenbuchOrder = () => {
    setKassenbuchPrintOrder('chronological')
    setKassenbuchCustomOrder({})
  }

  const moveKassenbuchTransaction = (date: string, sourceKey: string, targetKey: string) => {
    if (sourceKey === targetKey) return
    const day = kassenbuchDays.find((candidate) => candidate.date === date)
    if (!day) return
    const validKeys = day.transactions.map(kassenbuchTransactionKey)
    const saved = kassenbuchCustomOrder[date] ?? []
    const order = [...saved.filter((key) => validKeys.includes(key)), ...validKeys.filter((key) => !saved.includes(key))]
    const fromIndex = order.indexOf(sourceKey)
    const toIndex = order.indexOf(targetKey)
    if (fromIndex < 0 || toIndex < 0) return
    order.splice(toIndex, 0, ...order.splice(fromIndex, 1))
    setKassenbuchCustomOrder({ ...kassenbuchCustomOrder, [date]: order })
  }

  const moveKassenbuchByOffset = (date: string, key: string, offset: -1 | 1) => {
    const day = kassenbuchDays.find((candidate) => candidate.date === date)
    if (!day) return
    const keys = day.transactions.map(kassenbuchTransactionKey)
    const saved = kassenbuchCustomOrder[date] ?? []
    const order = [...saved.filter((item) => keys.includes(item)), ...keys.filter((item) => !saved.includes(item))]
    const index = order.indexOf(key)
    const target = order[index + offset]
    if (index < 0 || !target) return
    moveKassenbuchTransaction(date, key, target)
  }

  const formatStandardPrintAmount = (transaction: TransactionRow) => {
    const originalCurrency = normalizeCurrencyCode(transaction.currency)
    const workspaceCurrency = transaction.workspace_currency
      ? normalizeCurrencyCode(transaction.workspace_currency)
      : normalizeCurrencyCode(currentCompany?.currency ?? 'USD')
    const original = formatCurrency(transaction.amount, originalCurrency, intlLocale)
    if (originalCurrency === workspaceCurrency) return original
    if (transaction.workspace_amount === null || transaction.workspace_amount === undefined) {
      return `${original} · ${t('currencySnapshot.noSnapshot')}`
    }
    const base = formatCurrency(Number(transaction.workspace_amount), workspaceCurrency, intlLocale)
    return printCurrencyMode === 'both' ? `${original} · ${base}` : base
  }

  const formatTotalsByCurrency = (items: TransactionRow[]) => {
    const totals = getPrintPresentationTotals(items)
    const totalText = Object.entries(totals)
      .map(([currency, amount]) => formatCurrency(amount, currency, intlLocale))
      .join(' · ')

    return totalText || formatCurrency(0, normalizeCurrencyCode(currentCompany?.currency ?? 'USD'), intlLocale)
  }

  const getPrintPresentationTotals = (items: TransactionRow[]) => items.reduce<Record<string, number>>((acc, transaction) => {
      const hasSnapshot = transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
      const useWorkspace = printCurrencyMode === 'workspace' && hasSnapshot
      const currency = useWorkspace
        ? normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany?.currency ?? 'USD')
        : normalizeCurrencyCode(transaction.currency)
      const amount = useWorkspace ? Number(transaction.workspace_amount) : transaction.amount
      acc[currency] = (acc[currency] ?? 0) + amount
      return acc
    }, {})

  const formatNetTotals = (items: TransactionRow[]) => {
    const totals = items.reduce<Record<string, number>>((acc, transaction) => {
      const hasSnapshot = transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
      const useWorkspace = printCurrencyMode === 'workspace' && hasSnapshot
      const currency = useWorkspace
        ? normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany?.currency ?? 'USD')
        : normalizeCurrencyCode(transaction.currency)
      const amount = useWorkspace ? Number(transaction.workspace_amount) : transaction.amount
      acc[currency] = (acc[currency] ?? 0) + (transaction.type === 'income' ? amount : -amount)
      return acc
    }, {})
    const currencies = Object.keys(totals)

    if (currencies.length === 0) {
      return formatCurrency(0, normalizeCurrencyCode(currentCompany?.currency ?? 'USD'), intlLocale)
    }

    return currencies
      .map((currency) => formatCurrency(totals[currency], currency, intlLocale))
      .join(' · ')
  }

  const closingTransactions = includeOpeningBalance
    ? [...openingTransactions, ...printableTransactions]
    : printableTransactions
  const hasForeignCurrencySnapshots = printableTransactions.some((transaction) => (
    transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
    && normalizeCurrencyCode(transaction.currency) !== normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany?.currency ?? 'USD')
  ))

  const renderPrintCell = (transaction: TransactionRow | undefined) => {
    if (!transaction) return null
    const displayTitle = transaction.title || transaction.description || t('kassenbuch.genericTransaction')

    return (
      <div className="break-inside-avoid">
        <span className="font-medium">{displayTitle}</span>
        {transaction.title && transaction.description && (
          <span className="mt-1 block text-xs text-slate-600">{transaction.description}</span>
        )}
      </div>
    )
  }

  if (companyLoading || loading) {
    return (
      <PageContainer>
        <PageHeader title={t('transactions.title')} description={t('transactions.description')} />
        <LoadingSkeleton />
      </PageContainer>
    )
  }

  if (!currentCompany) {
    return (
      <PageContainer>
        <PageHeader title={t('transactions.title')} description={t('transactions.description')} />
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
      <PageHeader title={t('transactions.title')} description={currentCompany.name} className="pb-3 [&_p]:text-sm">
        <Button type="button" onClick={() => setShowForm((value) => !value)}>
          <Plus className="h-4 w-4" />
          {showForm ? t('common.cancel') : t('transactions.add')}
        </Button>
      </PageHeader>
      {refreshing && <p role="status" className="mb-3 text-xs text-slate-500">{t('app.refreshingData')}</p>}
      <FinanceToolbar compact filtersLabel={t('finance.filters')} utilitiesLabel={t('finance.utilities')}
        filters={<>
          <div className={`min-w-0 flex-[1_1_13rem] [&>label]:w-full ${searchQuery ? '[&_input]:border-blue-300 [&_input]:bg-blue-50' : ''}`}>
            <FinanceSearchInput value={searchQuery} onChange={(value) => { setSearchQuery(value); setPage(1); setSelectedTransactions([]) }} label={t('finance.search')} placeholder={t('finance.search')} />
          </div>
          {(activeFilters || activeOrder) && <Button variant="ghost" size="icon" aria-label={t('finance.reset')} title={t('finance.reset')}
            onClick={() => {
              setSearchQuery(''); setTypeFilter('all'); setCategoryFilter(''); setListFrom(''); setListTo('')
              setSortOrder('date-desc'); setGroupOrder('chronological'); setDayOrder('chronological')
              setPage(1); setSelectedTransactions([])
            }}><RotateCcw /></Button>}
          <div role="group" aria-label={t('transactions.typeFilter')} className="flex min-w-0 flex-wrap rounded-md border border-slate-200 bg-white p-0.5">
            {(['all', 'income', 'expense'] as const).map(value => (
              <button key={value} type="button" aria-pressed={typeFilter === value}
                onClick={() => { setTypeFilter(value); setPage(1); setSelectedTransactions([]) }}
                className="min-h-[34px] flex-auto rounded px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-700">
                {value === 'all' ? t('common.all') : value === 'income' ? t('income.title') : t('expenses.title')}
              </button>
            ))}
          </div>
          <AppSelect value={categoryFilter} onChange={(value) => { setCategoryFilter(value); setPage(1); setSelectedTransactions([]) }} options={[{ value: '', label: t('transactions.allCategories') }, ...transactionCategories.map((category) => ({ value: category, label: formatCategoryLabel(category, t) }))]} ariaLabel={t('transactions.categoryFilter')} className={`w-full sm:w-48 [&_.truncate]:whitespace-normal [&_.truncate]:break-words ${categoryFilter ? '[&>button]:border-blue-300 [&>button]:bg-blue-50' : ''}`} />
          <TransactionDates from={listFrom} to={listTo} change={(from, to) => {
            setListFrom(from); setListTo(to); setPage(1); setSelectedTransactions([])
          }} />
        </>}
        sorting={<>
          <TransactionMenu label={t('finance.orderMenu')} icon={ArrowDownUp} active={activeOrder}>
            <div className="grid gap-1"><span className="text-xs font-medium text-slate-600">{t('transactions.order')}</span>
              <AppSelect value={sortOrder} onChange={(value) => { setSortOrder(value as TransactionOrder); setPage(1) }} options={(['date-desc', 'date-asc', 'amount-desc', 'amount-asc', 'title-asc', 'title-desc'] as const).map((value) => ({ value, label: t(`transactions.order.${value}`) }))} ariaLabel={t('transactions.order')} className="w-full" />
            </div>
            <div className="grid gap-1"><span className="text-xs font-medium text-slate-600">{t('transactions.groupOrder')}</span>
              <AppSelect value={groupOrder} onChange={(value) => { setGroupOrder(value as TransactionGroupOrder); setPage(1) }} options={(['chronological', 'income-first', 'expenses-first'] as const).map((value) => ({ value, label: t(`transactions.group.${value}`) }))} ariaLabel={t('transactions.groupOrder')} className="w-full" />
            </div>
            <div className="grid gap-1"><span className="text-xs font-medium text-slate-600">{t('transactions.withinDay')}</span>
              <AppSelect value={dayOrder} onChange={(value) => { setDayOrder(value as TransactionDayOrder); setPage(1) }} options={(['chronological', 'income-first', 'expenses-first'] as const).map((value) => ({ value, label: t(`transactions.withinDay.${value}`) }))} ariaLabel={t('transactions.withinDay')} disabled={!sortOrder.startsWith('date-')} className="w-full" />
            </div>
          </TransactionMenu>
        </>}
        utilities={
          <TransactionMenu label={t('finance.fileMenu')} icon={ArrowRightLeft}>
            <Button data-menu-action variant="ghost" className="justify-start" onClick={() => fileInputRef.current?.click()} disabled={importing}><Upload />{importing ? t('transactions.importing') : t('common.importCsv')}</Button>
            <Button data-menu-action variant="ghost" className="justify-start" onClick={() => { setUseList(false); setExportOpen(true) }}><Download />{t('transactions.exportEks')}</Button>
            <Button data-menu-action variant="ghost" className="justify-start" onClick={() => { setUseList(false); setPrintFormatDialogOpen(true) }}><Printer />{t('common.print')}</Button>
          </TransactionMenu>
        }
      />

      {reportOpen && (
        <div
          className="no-print fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/40 px-4 py-[max(1rem,env(safe-area-inset-top))] sm:py-12"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeReport()
          }}
        >
          <section
            ref={reportRef} tabIndex={-1}
            onKeyDown={event => {
              if (event.key === 'Escape') closeReport()
              else trapFocusWithin(event.currentTarget, event)
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="print-format-title"
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl"
          >
            <h2 id="print-format-title" className="text-lg font-semibold text-slate-950">
              {exportOpen ? t('transactions.exportEks') : t('kassenbuch.printFormat')}
            </h2>
            <div className="mt-3 grid gap-2 text-sm">
              <TransactionDates report from={printFromDate} to={printToDate} change={(from, to) => {
                setPrintFromDate(from); setPrintToDate(to)
              }} />
              {!cashReport && <label className="flex items-center gap-2">
                <input type="checkbox" className="size-4 accent-blue-700" checked={useList} disabled={invalidList}
                  onChange={event => {
                    setUseList(event.target.checked)
                    if (event.target.checked) {
                      originalDates.current = { from: printFromDate, to: printToDate }
                      setPrintFromDate(listFrom)
                      setPrintToDate(listTo)
                    } else {
                      setPrintFromDate(originalDates.current.from)
                      setPrintToDate(originalDates.current.to)
                    }
                  }} />
                {t('finance.useList')}
              </label>}
              <p className="text-xs text-slate-600">{useList && !cashReport ? t('finance.listScope') : t('finance.periodScope')}</p>
              {(invalidReport || emptyReport) && <p role="alert" className="text-red-700">{invalidReport ? t('finance.invalidDateRange') : t('common.noData')}</p>}
            </div>
            {!exportOpen && <>
              <label className="mt-3 flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"><input type="checkbox" checked={includeOpeningBalance} onChange={(event) => handleOpeningBalanceChange(event.target.checked)} className="h-4 w-4" />{t('transactions.includeOpeningBalance')}</label>
            <div className="mt-4 grid gap-2">
              {(['standard', 'kassenbuch'] as const).map((format) => (
                <label key={format} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-slate-200 px-4 py-3 text-sm font-medium">
                  <input
                    type="radio"
                    name="transaction-print-format"
                    value={format}
                    checked={selectedPrintFormat === format}
                    onChange={() => setSelectedPrintFormat(format)}
                    className="h-4 w-4"
                  />
                  {format === 'standard' ? t('kassenbuch.standard') : t('kassenbuch.title')}
                </label>
              ))}
            </div>
            {selectedPrintFormat === 'kassenbuch' && (
              <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                <label className="block space-y-1">
                  <span className="text-sm font-medium text-slate-900">{t('kassenbuch.ordering')}</span>
                  <AppSelect
                    value={kassenbuchPrintOrder}
                    onChange={handleKassenbuchPrintOrderChange}
                    ariaLabel={t('kassenbuch.ordering')}
                    options={(['chronological', 'income-first', 'expenses-first', 'custom'] as const).map((order) => ({
                      value: order,
                      label: t(`kassenbuch.order.${order}`),
                    }))}
                  />
                </label>
                {kassenbuchPrintOrder !== 'chronological' && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                    {t('kassenbuch.nonChronologicalBalanceNote')}
                  </p>
                )}
                {kassenbuchPrintOrder === 'custom' && (
                  <div className="space-y-3">
                    <p className="text-xs leading-5 text-slate-600">{t('kassenbuch.customOrderHint')}</p>
                    <Button type="button" variant="outline" onClick={resetKassenbuchOrder}>
                      {t('kassenbuch.resetChronological')}
                    </Button>
                    <div className="max-h-72 space-y-4 overflow-y-auto overscroll-contain rounded-md border border-slate-200 p-3">
                      {kassenbuchDays.length === 0 && <p className="text-sm text-slate-500">{t('common.noData')}</p>}
                      {kassenbuchDays.map(({ date, transactions }) => {
                        const saved = kassenbuchCustomOrder[date] ?? []
                        const keys = transactions.map(kassenbuchTransactionKey)
                        const orderedKeys = [...saved.filter((key) => keys.includes(key)), ...keys.filter((key) => !saved.includes(key))]
                        const orderedRows = orderedKeys.map((key) => transactions.find((row) => kassenbuchTransactionKey(row) === key)).filter((row): row is typeof transactions[number] => Boolean(row))
                        return (
                          <section key={date} className="space-y-2">
                            <h3 className="text-xs font-semibold text-slate-700">{formatPrintDate(date)}</h3>
                            <ol className="space-y-1">
                              {orderedRows.map((row, index) => {
                                const key = kassenbuchTransactionKey(row)
                                const amount = row.incomeMinor ?? row.expenseMinor ?? 0
                                return (
                                  <li
                                    key={key}
                                    draggable
                                    onDragStart={(event) => event.dataTransfer.setData('application/x-leonety-kassenbuch-order', JSON.stringify({ date, key }))}
                                    onDragOver={(event) => event.preventDefault()}
                                    onDrop={(event) => {
                                      event.preventDefault()
                                      try {
                                        const source = JSON.parse(event.dataTransfer.getData('application/x-leonety-kassenbuch-order')) as { date?: string; key?: string }
                                        if (source.date === date && source.key) moveKassenbuchTransaction(date, source.key, key)
                                      } catch {
                                        // Ignore malformed drag payloads; ordering remains unchanged.
                                      }
                                    }}
                                    className="flex min-w-0 items-center gap-2 rounded border border-slate-200 bg-white px-2 py-2"
                                  >
                                    <GripVertical aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
                                    <span className="min-w-0 flex-1 truncate text-xs">
                                      <span className="font-medium">{row.transaction.type === 'income' ? t('kassenbuch.income') : t('kassenbuch.expenses')}</span>
                                      {' · '}{getKassenbuchText(row.transaction, t('kassenbuch.genericTransaction'))}
                                      {' · '}{formatMinorCurrency(amount)}
                                    </span>
                                    <button type="button" title={t('kassenbuch.moveEarlier')} aria-label={t('kassenbuch.moveEarlier')} disabled={index === 0} onClick={() => moveKassenbuchByOffset(date, key, -1)} className="rounded p-1 text-slate-600 disabled:opacity-30">
                                      <ArrowUp aria-hidden="true" className="h-4 w-4" />
                                    </button>
                                    <button type="button" title={t('kassenbuch.moveLater')} aria-label={t('kassenbuch.moveLater')} disabled={index === orderedRows.length - 1} onClick={() => moveKassenbuchByOffset(date, key, 1)} className="rounded p-1 text-slate-600 disabled:opacity-30">
                                      <ArrowDown aria-hidden="true" className="h-4 w-4" />
                                    </button>
                                  </li>
                                )
                              })}
                            </ol>
                          </section>
                        )
                      })}
                    </div>
                  </div>
                )}
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-slate-900">
                  <input
                    type="checkbox"
                    checked={showKassenbuchMonthEndBalance}
                    onChange={(event) => setShowKassenbuchMonthEndBalance(event.target.checked)}
                    className="h-4 w-4"
                  />
                  {t('kassenbuch.showMonthEndBalance')}
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-slate-900">
                  <input
                    type="checkbox"
                    checked={showKassenbuchPageNumbers}
                    onChange={(event) => setShowKassenbuchPageNumbers(event.target.checked)}
                    className="h-4 w-4"
                  />
                  {t('kassenbuch.showPageNumbers')}
                </label>
                <p className="text-xs leading-5 text-slate-600">
                  {t('kassenbuch.pageNumberingHint')}
                </p>
              </div>
            )}
            {selectedPrintFormat === 'standard' && hasForeignCurrencySnapshots && (
              <fieldset className="mt-4 border-t border-slate-200 pt-4">
                <legend className="mb-2 text-sm font-semibold">{t('common.currency')}</legend>
                <div className="grid gap-2">
                  {(['workspace', 'both'] as const).map((mode) => (
                    <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-slate-200 px-3 py-2 text-sm">
                      <input type="radio" name="transaction-print-currency" checked={printCurrencyMode === mode} onChange={() => setPrintCurrencyMode(mode)} className="h-4 w-4" />
                      {mode === 'workspace' ? t('currencySnapshot.workspaceOnly') : t('currencySnapshot.originalAndWorkspace')}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            </>}
            <div className="mt-5 flex flex-col-reverse justify-end gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={closeReport}>
                {t('common.cancel')}
              </Button>
              <Button type="button" disabled={invalidReport || emptyReport} onClick={() => exportOpen ? handleEksExport() : handlePrint(selectedPrintFormat)}>
                {exportOpen ? <><Download />{t('transactions.exportEks')}</> : <><Printer />{t('common.print')}</>}
              </Button>
            </div>
          </section>
        </div>
      )}

      {activePrintFormat === 'standard' && <div className="print-area print-compact print-report hidden">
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
            <p className="text-sm text-slate-600">
              {t('transactions.title')} · {printFromDate || '...'} - {printToDate || '...'}
            </p>
            <p className="text-xs text-slate-600">
              {t('transactions.printOrdering')}: {t(`transactions.order.${sortOrder}`)} · {t(`transactions.group.${groupOrder}`)} · {t('transactions.withinDay')}: {t(`transactions.withinDay.${dayOrder}`)}
            </p>
            <p className="text-xs text-slate-600">{t('common.currency')}: {printCurrencyMode === 'workspace' ? t('currencySnapshot.workspaceOnly') : t('currencySnapshot.originalAndWorkspace')}</p>
            <p className="text-xs text-slate-600">
              {t('transactions.printFilters')}: {!useList || typeFilter === 'all' ? t('transactions.allTypes') : typeFilter === 'income' ? t('income.title') : t('expenses.title')}
              {useList && categoryFilter ? ` · ${formatCategoryLabel(categoryFilter, t)}` : ''}
              {useList && searchQuery.trim() ? ` · ${t('finance.search')}: ${searchQuery.trim()}` : ''}
            </p>
            {companyAddress && <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{companyAddress}</p>}
          </div>
        </div>
        {includeOpeningBalance && (
          <div className="mb-2 border border-slate-300 bg-slate-50 px-3 py-2 text-left text-sm">
            <span className="font-medium">{t('dashboard.openingBalance')}:</span>{' '}
            <span className="font-semibold">{formatNetTotals(openingTransactions)}</span>
          </div>
        )}
        <table className="w-full table-fixed border-collapse text-xs">
          <thead>
            <tr>
              <th className="border p-2 text-left">{t('common.date')}</th>
              <th className="border p-2 text-left">{t('transactions.type')}</th>
              <th className="border p-2 text-left">{t('transactions.titleLabel')}</th>
              <th className="border p-2 text-left">{t('common.category')}</th>
              <th className="border p-2 text-right">{t('common.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {printableTransactions.map((transaction) => (
              <tr key={`print-row-${transaction.type}:${transaction.id}`}>
                <td className="whitespace-nowrap border p-2 align-top">{new Date(`${transaction.date}T00:00:00`).toLocaleDateString(intlLocale)}</td>
                <td className="break-words border p-2 align-top">{transaction.type === 'income' ? t('income.title') : t('expenses.title')}</td>
                <td className="border p-2 align-top">{renderPrintCell(transaction)}</td>
                <td className="break-words border p-2 align-top">{formatCategoryLabel(transaction.category, t)}</td>
                <td className="whitespace-nowrap border p-2 text-right align-top font-semibold">{formatStandardPrintAmount(transaction)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="border p-2 text-right" colSpan={3}>
                {t('income.title')}: {formatTotalsByCurrency(printColumns.incomes)}
              </td>
              <td className="border p-2 text-right" colSpan={2}>
                {t('expenses.title')}: {formatTotalsByCurrency(printColumns.expenses)}
              </td>
            </tr>
          </tfoot>
        </table>
        <div className="mt-3 space-y-1 border-t-2 border-slate-900 pt-2 text-right">
          <p className="text-sm font-semibold">
            {t('dashboard.periodResult')}: {formatNetTotals(printableTransactions)}
          </p>
          <p className="text-base font-bold">
            {t('dashboard.closingBalance')}: {formatNetTotals(closingTransactions)}
          </p>
        </div>
      </div>}

      {activePrintFormat === 'kassenbuch' && (
        <div className="print-area print-kassenbuch hidden">
          {showKassenbuchPageNumbers && (
            <style media="print">{`
              @page {
                @bottom-center {
                  content: ${JSON.stringify(`${t('kassenbuch.page')} `)} counter(page);
                  color: #4b5563;
                  font-family: Arial, Helvetica, sans-serif;
                  font-size: 8pt;
                }
              }
            `}</style>
          )}
          <header className="kassenbuch-header">
            <div className="kassenbuch-identity">
              {companyLogo && (
                // The print-only workspace logo may be a data URL or an external provider URL.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={companyLogo} alt="" className="kassenbuch-company-logo" />
              )}
              <div>
                <p className="kassenbuch-company">{currentCompany.name}</p>
                {companyAddress && <p className="kassenbuch-address">{companyAddress}</p>}
              </div>
            </div>
            <div className="kassenbuch-document-meta">
              <h1>{t('kassenbuch.title')}</h1>
              <dl>
                <div><dt>{t('kassenbuch.period')}</dt><dd>{formatPrintDate(printFromDate)} – {formatPrintDate(printToDate)}</dd></div>
                <div><dt>{t('kassenbuch.currency')}</dt><dd>{kassenbuchCurrency}</dd></div>
              </dl>
            </div>
          </header>

          <div className="kassenbuch-opening">
            <span>{t('dashboard.openingBalance')}</span>
            <strong>{formatMinorCurrency(kassenbuch.openingBalanceMinor)}</strong>
          </div>

          {kassenbuchPrintOrder !== 'chronological' && (
            <p className="kassenbuch-notes">{t('kassenbuch.nonChronologicalBalanceNote')}</p>
          )}

          {kassenbuchPresentation.months.map((month, monthIndex) => (
            <section key={month.key} className="kassenbuch-month">
              <h2>{formatPrintMonth(month.key)}</h2>
              {monthIndex > 0 && (
                <div className="kassenbuch-month-opening">
                  <span>{t('dashboard.openingBalance')}</span>
                  <strong>{formatMinorCurrency(month.openingBalanceMinor)}</strong>
                </div>
              )}
              <table className="kassenbuch-table">
                <colgroup>
                  <col className="kassenbuch-income-column" />
                  <col className="kassenbuch-expense-column" />
                  <col className="kassenbuch-date-column" />
                  <col className="kassenbuch-balance-column" />
                  <col className="kassenbuch-text-column" />
                </colgroup>
                <thead>
                  <tr>
                    <th>{t('kassenbuch.income')}</th>
                    <th>{t('kassenbuch.expenses')}</th>
                    <th>{t('kassenbuch.date')}</th>
                    <th>{t('kassenbuch.balance')}</th>
                    <th>{t('kassenbuch.text')}</th>
                  </tr>
                </thead>
                <tbody>
                  {month.rows.map((row, index) => row.kind === 'transaction' ? (
                    <tr key={`${row.transaction.type}:${row.transaction.id}`} className="kassenbuch-transaction-row">
                      <td className="kassenbuch-amount">{row.incomeMinor === null ? '' : formatMinorCurrency(row.incomeMinor)}</td>
                      <td className="kassenbuch-amount">{row.expenseMinor === null ? '' : formatMinorCurrency(row.expenseMinor)}</td>
                      <td className="kassenbuch-date">{formatPrintDate(row.transaction.date)}</td>
                      <td className="kassenbuch-amount">{kassenbuchPrintOrder === 'chronological' ? formatMinorCurrency(row.balanceMinor) : ''}</td>
                      <td className="kassenbuch-text">{getKassenbuchText(row.transaction, t('kassenbuch.genericTransaction'))}</td>
                    </tr>
                  ) : (
                    <tr key={`daily-closing:${row.date}:${index}`} className="kassenbuch-daily-closing">
                      <td />
                      <td />
                      <td className="kassenbuch-date">{formatPrintDate(row.date)}</td>
                      <td className="kassenbuch-amount">{formatMinorCurrency(row.balanceMinor)}</td>
                      <td className="kassenbuch-text">{t('kassenbuch.dailyClosing')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {showKassenbuchMonthEndBalance && (
                <div className="kassenbuch-month-end">
                  <span>
                    {(isFullCalendarMonthSelected(month.key, printFromDate, printToDate)
                      ? t('kassenbuch.monthEndBalance')
                      : t('kassenbuch.partialMonthEndBalance'))
                      .replace('{month}', formatPrintMonth(month.key))}
                  </span>
                  <strong>{formatMinorCurrency(month.closingBalanceMinor)}</strong>
                </div>
              )}
            </section>
          ))}

          <section className="kassenbuch-period-summary">
            <h2>{t('kassenbuch.summary')}</h2>
            <dl>
              <div><dt>{t('dashboard.openingBalance')}</dt><dd>{formatMinorCurrency(kassenbuch.openingBalanceMinor)}</dd></div>
              <div><dt>{t('kassenbuch.income')}</dt><dd>{formatMinorCurrency(kassenbuch.incomeTotalMinor)}</dd></div>
              <div><dt>{t('kassenbuch.expenses')}</dt><dd>{formatMinorCurrency(kassenbuch.expenseTotalMinor)}</dd></div>
              <div className="kassenbuch-final-balance">
                <dt>{t('kassenbuch.finalBalanceOn').replace('{date}', formatPrintDate(periodEndDate))}</dt>
                <dd>{formatMinorCurrency(kassenbuch.closingBalanceMinor)}</dd>
              </div>
            </dl>
          </section>

          {(kassenbuch.unclassifiedPaymentCount > 0 ||
            kassenbuch.excludedNonCashCount > 0 ||
            kassenbuch.excludedCurrencyCount > 0) && (
            <footer className="kassenbuch-notes">
              {kassenbuch.unclassifiedPaymentCount > 0 && (
                <p>{t('kassenbuch.unclassifiedNotice').replace('{count}', String(kassenbuch.unclassifiedPaymentCount))}</p>
              )}
              {kassenbuch.excludedNonCashCount > 0 && (
                <p>{t('kassenbuch.nonCashNotice').replace('{count}', String(kassenbuch.excludedNonCashCount))}</p>
              )}
              {kassenbuch.excludedCurrencyCount > 0 && (
                <p>{t('kassenbuch.currencyNotice').replace('{count}', String(kassenbuch.excludedCurrencyCount))}</p>
              )}
            </footer>
          )}
        </div>
      )}

      {errorMessage && (
        <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-red-800">{errorMessage}</div>
      )}
      {message && (
        <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-4 text-green-800">{message}</div>
      )}

      {selectedTransactions.length > 0 && (
        <section className="mb-3 flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1" aria-label={t('transactions.bulkActions')}>
          {selectedTransactions.length > 0 && <span aria-live="polite" className="text-sm text-slate-600">{t('finance.selectedCount').replace('{count}', String(selectedTransactions.length))}</span>}
          <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => setShowBulkRename((value) => !value)}>{showBulkRename ? t('common.cancel') : t('transactions.bulkRename')}</Button>
        </section>
      )}

      {selectedTransactions.length > 0 && (
        <Card className="mb-6">
          <CardHeader><CardTitle>{t('transactions.bulkEditTitle').replace('{count}', String(selectedTransactions.length))}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-600">{t('transactions.bulkEditWarning').replace('{count}', String(selectedTransactions.length))}</p>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="rounded-md border p-3">
                <span className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={bulkEdit.category.enabled} onChange={(event) => setBulkEdit((current) => ({ ...current, category: { ...current.category, enabled: event.target.checked } }))} />{t('transactions.bulkCategory')}</span>
                <input disabled={!bulkEdit.category.enabled} value={bulkEdit.category.value} onChange={(event) => setBulkEdit((current) => ({ ...current, category: { ...current.category, value: event.target.value } }))} className="mt-2 w-full rounded-md border px-3 py-2 disabled:bg-slate-100" />
              </label>
              <label className="rounded-md border p-3">
                <span className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={bulkEdit.date.enabled} onChange={(event) => setBulkEdit((current) => ({ ...current, date: { ...current.date, enabled: event.target.checked } }))} />{t('transactions.bulkDate')}</span>
                <input type="date" disabled={!bulkEdit.date.enabled} value={bulkEdit.date.value} onChange={(event) => setBulkEdit((current) => ({ ...current, date: { ...current.date, value: event.target.value } }))} className="mt-2 w-full rounded-md border px-3 py-2 disabled:bg-slate-100" />
              </label>
              <label className="rounded-md border p-3">
                <span className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={bulkEdit.payment_method.enabled} onChange={(event) => setBulkEdit((current) => ({ ...current, payment_method: { ...current.payment_method, enabled: event.target.checked } }))} />{t('transactions.bulkPaymentMethod')}</span>
                <AppSelect disabled={!bulkEdit.payment_method.enabled} value={bulkEdit.payment_method.value} onChange={(value) => setBulkEdit((current) => ({ ...current, payment_method: { ...current.payment_method, value } }))} options={[{ value: '', label: t('common.none') }, { value: 'cash', label: t('invoices.paymentCash') }, { value: 'bank_transfer', label: t('invoices.paymentBankTransfer') }, { value: 'card', label: t('invoices.paymentCard') }]} className="mt-2" />
              </label>
              <label className="rounded-md border p-3">
                <span className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={bulkEdit.note.enabled} onChange={(event) => setBulkEdit((current) => ({ ...current, note: { ...current.note, enabled: event.target.checked } }))} />{t('transactions.bulkNote')}</span>
                <input disabled={!bulkEdit.note.enabled} value={bulkEdit.note.value} onChange={(event) => setBulkEdit((current) => ({ ...current, note: { ...current.note, value: event.target.value } }))} className="mt-2 w-full rounded-md border px-3 py-2 disabled:bg-slate-100" />
              </label>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSelectedTransactions([])}>{t('common.cancel')}</Button>
              <Button type="button" onClick={() => void handleSelectedUpdate()}>{t('transactions.bulkConfirm')}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {selectedTransactions.length > 0 && showBulkRename && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>{t('transactions.bulkRename')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleBulkRename} className="grid gap-4 md:grid-cols-5">
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('transactions.bulkTarget')}</span>
                <AppSelect
                  value={bulkRename.target}
                  onChange={(value) => setBulkRename({ ...bulkRename, target: value as BulkRenameTarget })}
                  options={[
                    { value: 'income', label: t('income.title') },
                    { value: 'expense', label: t('expenses.title') },
                    { value: 'all', label: t('transactions.all') },
                  ]}
                />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('transactions.bulkField')}</span>
                <AppSelect
                  value={bulkRename.field}
                  onChange={(value) => setBulkRename({ ...bulkRename, field: value as BulkRenameField })}
                  options={[
                    { value: 'title', label: t('transactions.titleLabel') },
                    { value: 'description', label: t('common.description') },
                    { value: 'category', label: t('common.category') },
                  ]}
                />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('transactions.bulkOldValue')}</span>
                <input
                  value={bulkRename.from}
                  onChange={(event) => setBulkRename({ ...bulkRename, from: event.target.value })}
                  className="w-full rounded-md border px-3 py-2"
                  placeholder={t('transactions.bulkOldValuePlaceholder')}
                  required
                />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('transactions.bulkNewValue')}</span>
                <input
                  value={bulkRename.to}
                  onChange={(event) => setBulkRename({ ...bulkRename, to: event.target.value })}
                  className="w-full rounded-md border px-3 py-2"
                  placeholder={t('transactions.bulkNewValuePlaceholder')}
                  required
                />
              </label>
              <div className="flex items-end">
                <Button type="submit" className="w-full">{t('transactions.bulkApply')}</Button>
              </div>
              <p className="text-xs text-slate-500 md:col-span-5">
                {t('transactions.bulkHint')}
              </p>
              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 md:col-span-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-slate-700">
                    {t('transactions.bulkMatches').replace('{count}', String(bulkRenameMatches.length))}
                  </p>
                  {bulkRenameMatches.length > 0 && (
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={selectedBulkRenameIds.length === bulkRenameMatches.length}
                        onChange={(event) => {
                          setSelectedBulkRenameIds(event.target.checked
                            ? bulkRenameMatches.map((transaction) => `${transaction.type}:${transaction.id}`)
                            : []
                          )
                        }}
                        className="h-4 w-4"
                      />
                      {t('transactions.bulkSelectAll')}
                    </label>
                  )}
                </div>
                {bulkRenameMatches.length === 0 ? (
                  <p className="text-sm text-slate-500">{t('transactions.bulkNoMatches')}</p>
                ) : (
                  <div className="max-h-56 space-y-2 overflow-y-auto">
                    {bulkRenameMatches.map((transaction) => {
                      const rowId = `${transaction.type}:${transaction.id}`
                      return (
                        <label key={rowId} className="flex items-start gap-2 rounded-md bg-white p-2 text-sm">
                          <input
                            type="checkbox"
                            checked={selectedBulkRenameIds.includes(rowId)}
                            onChange={(event) => {
                              setSelectedBulkRenameIds((prev) => event.target.checked
                                ? [...prev, rowId]
                                : prev.filter((id) => id !== rowId)
                              )
                            }}
                            className="mt-1 h-4 w-4"
                          />
                          <span className="min-w-0">
                            <span className="block font-medium text-slate-900">
                              {transaction.type === 'income' ? t('income.title') : t('expenses.title')} · {transaction.title || transaction.description || transaction.date}
                            </span>
                            <span className="block truncate text-slate-600">
                              {transaction.title && transaction.description ? `${transaction.description} · ` : ''}{formatCategoryLabel(transaction.category, t)} · {transaction.date} · {formatCurrency(transaction.amount, normalizeCurrencyCode(transaction.currency), intlLocale)}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {showForm && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>{t('transactions.add')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="grid gap-4 md:grid-cols-3">
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('transactions.type')}</span>
                <AppSelect
                  value={formData.type}
                  onChange={(value) => setFormData({ ...formData, type: value as 'income' | 'expense' })}
                  options={[
                    { value: 'income', label: t('income.title') },
                    { value: 'expense', label: t('expenses.title') },
                  ]}
                />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('common.amount')}</span>
                <input type="text" inputMode="decimal" value={formData.amount} onChange={(event) => setFormData({ ...formData, amount: event.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.amountPlaceholder')} required />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('common.currency')}</span>
                <AppSelect
                  value={formData.currency}
                  onChange={(value) => setFormData({ ...formData, currency: normalizeCurrencyCode(value) })}
                  options={currencyOptions.map((option) => ({ value: option.code, label: `${option.code} - ${option.label}` }))}
                />
              </label>
              <div className="text-sm text-slate-600 md:col-span-3" aria-live="polite">
                {latestRateLoading
                  ? t('currencySnapshot.rateLoading')
                  : latestRate === null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD')
                    ? t('currencySnapshot.rateUnavailable')
                    : normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD')
                      ? `${t('currencySnapshot.rate')}: 1 ${normalizeCurrencyCode(formData.currency)} = ${Number(latestRate).toFixed(6)} ${normalizeCurrencyCode(currentCompany.currency ?? 'USD')}`
                      : t('currencySnapshot.rate') + ': 1'}
                {conversionPreview !== null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && (
                  <span className="mt-1 block">{t('currencySnapshot.preview').replace('{amount}', formatCurrency(Number(conversionPreview), currentCompany.currency ?? 'USD', intlLocale))}</span>
                )}
                {latestRate === null && normalizeCurrencyCode(formData.currency) !== normalizeCurrencyCode(currentCompany.currency ?? 'USD') && (
                  <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void retryRateLookup()} disabled={latestRateLoading}>{t('currencySnapshot.retry')}</Button>
                )}
              </div>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('common.date')}</span>
                <input type="date" value={formData.date} onChange={(event) => setFormData({ ...formData, date: event.target.value })} className="w-full rounded-md border px-3 py-2" required />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-medium">{t('common.category')}</span>
                <input value={formData.category} onChange={(event) => setFormData({ ...formData, category: event.target.value })} className="w-full rounded-md border px-3 py-2" />
              </label>
              <label className="space-y-1 md:col-span-3">
                <span className="text-sm font-medium">{t('transactions.titleLabel')}</span>
                <input value={formData.title} onChange={(event) => setFormData({ ...formData, title: event.target.value })} className="w-full rounded-md border px-3 py-2" placeholder={t('transactions.titlePlaceholder')} />
              </label>
              <label className="space-y-1 md:col-span-3">
                <span className="text-sm font-medium">{t('common.description')}</span>
                <input value={formData.description} onChange={(event) => setFormData({ ...formData, description: event.target.value })} className="w-full rounded-md border px-3 py-2" required />
              </label>
              <div className="md:col-span-3">
                <Button type="submit">{t('transactions.save')}</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {invalidList ? <p role="alert" className="text-sm text-red-700">{t('finance.invalidDateRange')}</p> : sortedTransactions.length === 0 ? (
        <FinanceEmptyState filtered={transactions.length > 0} emptyTitle={t('finance.noTransactionsYet')} emptyDescription={t('transactions.emptyDescription')} filteredTitle={t('finance.filteredEmptyTitle')} filteredDescription={t('finance.filteredEmptyDescription')} action={{ label: t('transactions.add'), onClick: () => setShowForm(true) }} />
      ) : (
        <FinanceListShell selectPage={<FinanceSelectionBar checked={allVisibleTransactionsSelected} partial={visibleTransactionKeys.some(key => selectedTransactionSet.has(key))} onCheckedChange={toggleVisibleTransactions} selectVisibleLabel={t('finance.selectVisible')} />} titleLabel={t('transactions.titleLabel')} categoryLabel={t('common.category')} dateLabel={t('common.date')} amountLabel={t('common.amount')} selectionLabel={t('transactions.select')} actionsLabel={t('finance.actions')}>
          {paginatedTransactions.map((transaction) => {
            const isIncome = transaction.type === 'income'
            const Icon = isIncome ? ArrowUpCircle : ArrowDownCircle

            return (
              <FinanceListRow
                key={`${transaction.type}-${transaction.id}`}
                title={transaction.title || transaction.description || '-'}
                description={transaction.title ? transaction.description : undefined}
                badge={<span title={isIncome ? t('income.title') : t('expenses.title')} className={`inline-flex shrink-0 items-center py-0.5 ${isIncome ? 'text-emerald-700' : 'text-red-700'}`}><Icon className="h-4 w-4" /><span className="sr-only">{isIncome ? t('income.title') : t('expenses.title')}</span></span>}
                category={formatCategoryLabel(transaction.category, t)}
                date={new Date(`${transaction.date}T00:00:00`).toLocaleDateString(intlLocale)}
                amount={transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
                  && normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany.currency) !== normalizeCurrencyCode(transaction.currency)
                  ? formatCurrency(Number(transaction.workspace_amount), normalizeCurrencyCode(transaction.workspace_currency), intlLocale)
                  : formatCurrency(transaction.amount, normalizeCurrencyCode(transaction.currency), intlLocale)}
                amountDetail={transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
                  && normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany.currency) !== normalizeCurrencyCode(transaction.currency)
                  ? formatCurrency(transaction.amount, normalizeCurrencyCode(transaction.currency), intlLocale)
                  : undefined}
                conversionRate={transaction.workspace_amount !== null && transaction.workspace_amount !== undefined
                  && normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany.currency) !== normalizeCurrencyCode(transaction.currency)
                  ? { rate: transaction.exchange_rate, source: transaction.exchange_rate_source, rateDate: transaction.exchange_rate_date, fromCurrency: normalizeCurrencyCode(transaction.currency), toCurrency: normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany.currency), locale: intlLocale, label: t('currencySnapshot.rate') }
                  : undefined}
                conversionStatus={normalizeCurrencyCode(transaction.workspace_currency ?? currentCompany.currency) !== normalizeCurrencyCode(transaction.currency)
                  && (transaction.workspace_amount === null || transaction.workspace_amount === undefined)
                  ? { label: t('currencySnapshot.noSnapshotShort'), detail: t('currencySnapshot.noSnapshot') }
                  : undefined}
                selection={<label className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-md hover:bg-blue-50"><input type="checkbox" checked={selectedTransactionSet.has(getSelectionKey(transaction))} onChange={(event) => { const key = getSelectionKey(transaction); setSelectedTransactions((current) => event.target.checked ? [...new Set([...current, key])] : current.filter((value) => value !== key)) }} aria-label={`${t('transactions.select')} ${transaction.title || transaction.description || transaction.date}`} className="size-4 accent-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2" /></label>}
                actions={<Button size="icon" variant="outline" onClick={() => handleCopyTransaction(transaction)} aria-label={`${t('common.copy')} ${transaction.title || transaction.description || transaction.date}`} title={t('common.copy')}><Copy className="h-4 w-4" /></Button>}
              />
            )
          })}
        </FinanceListShell>
      )}
      {sortedTransactions.length > 0 && <FinancePagination page={financePage.page} totalPages={totalPages} totalItems={sortedTransactions.length} label={t('finance.pagination')} previousLabel={t('finance.previous')} nextLabel={t('finance.next')} onPageChange={setPage} pageSize={pageSize} pageSizeLabel={t('finance.pageSize')} onPageSizeChange={(value) => { setPageSize(value); setPage(1) }} />}
    </PageContainer>
  )
}
