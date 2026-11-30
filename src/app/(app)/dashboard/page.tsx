'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { PageContainer, PageHeader, EmptyState, LoadingSkeleton } from '@/components'
import { createClient } from '@/lib/supabase-client'
import { getSavedAmountInWorkspaceCurrency, normalizeCurrencyCode } from '@/lib/currency'
import { useCurrencyFormat } from '@/contexts/currency-format-context'
import { useCompany } from '@/contexts/company-context'
import { useAccountAccess } from '@/hooks/use-account-access'
import { useI18n } from '@/contexts/i18n-context'
import { AppSelect } from '@/components/app-select'
import { AlertTriangle, Boxes, Building2, CalendarDays, Filter, Package, RotateCw, Users, X } from 'lucide-react'
import { getIntlLocale } from '@/lib/i18n-shared'
import { Button } from '@/components/ui/button'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import { getAppDataMemory, getAppViewMemory, setAppDataMemory, setAppViewMemory } from '@/lib/app-navigation-memory'
import { dashboardFinancialColumns, dashboardLegacyFinancialColumns, dashboardTimeEntryColumns, isMissingDashboardSnapshotColumns } from '@/lib/performance-query-projections'
import { getDashboardAttentionDisplayState, type DashboardAttentionItem } from '@/lib/dashboard-attention'

interface Income {
  id: string
  amount: number
  description: string
  category: string
  date: string
  currency: string
  company_id: string
  exchange_rate?: number
  workspace_currency?: string
  workspace_amount?: number | string | null
}

interface Expense {
  id: string
  amount: number
  description: string
  category: string
  date: string
  currency: string
  company_id: string
  exchange_rate?: number
  workspace_currency?: string
  workspace_amount?: number | string | null
}

interface TimeEntry {
  id: string
  description: string
  hours: number
  date: string
  company_id: string
}

interface DashboardMemory {
  incomes: Income[]
  expenses: Expense[]
  timeEntries: TimeEntry[]
}

interface DashboardViewMemory {
  periodPreset: PeriodPreset
  filterFromDate: string
  filterToDate: string
  groupByMonth: boolean
  sortBy: 'date' | 'amount'
  sortDirection: 'asc' | 'desc'
}

type PeriodPreset = 'all' | 'this_month' | 'last_month' | 'this_year' | 'custom'
type AttentionState = { scope: string; status: 'loaded' | 'partial' | 'error' | 'loading'; items: DashboardAttentionItem[] }

function toDateInputValue(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getPeriodRange(preset: PeriodPreset) {
  const now = new Date()
  if (preset === 'all') return { from: '', to: '' }
  if (preset === 'this_year') return { from: `${now.getFullYear()}-01-01`, to: toDateInputValue(now) }
  if (preset === 'last_month') {
    const from = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const to = new Date(now.getFullYear(), now.getMonth(), 0)
    return { from: toDateInputValue(from), to: toDateInputValue(to) }
  }
  if (preset === 'this_month') {
    return { from: toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)), to: toDateInputValue(now) }
  }
  return null
}

export default function DashboardPage() {
  const { format: formatCurrency } = useCurrencyFormat()
  const router = useRouter()
  const [supabase] = useState(() => createClient())
  const { currentCompany, loading: companyLoading } = useCompany()
  const attentionCompanyId = currentCompany?.id
  const dataMemoryKey = currentCompany ? `dashboard:${currentCompany.id}` : ''
  const viewMemoryKey = currentCompany ? `dashboard-view:${currentCompany.id}` : ''
  const initialDataMemory = dataMemoryKey ? getAppDataMemory<DashboardMemory>(dataMemoryKey) : undefined
  const initialViewMemory = viewMemoryKey ? getAppViewMemory<DashboardViewMemory>(viewMemoryKey) : undefined
  const [incomes, setIncomes] = useState<Income[]>(() => initialDataMemory?.value.incomes ?? [])
  const [expenses, setExpenses] = useState<Expense[]>(() => initialDataMemory?.value.expenses ?? [])
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>(() => initialDataMemory?.value.timeEntries ?? [])
  const [loading, setLoading] = useState(() => !initialDataMemory)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [attention, setAttention] = useState<AttentionState>({ scope: '', status: 'loaded', items: [] })
  const [attentionRetryKey, setAttentionRetryKey] = useState(0)
  const [accountEmail, setAccountEmail] = useState<string | null | undefined>(undefined)
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>(() => initialViewMemory?.periodPreset ?? 'this_month')
  const [filterFromDate, setFilterFromDate] = useState(() => initialViewMemory?.filterFromDate ?? getPeriodRange('this_month')?.from ?? '')
  const [filterToDate, setFilterToDate] = useState(() => initialViewMemory?.filterToDate ?? getPeriodRange('this_month')?.to ?? '')
  const [groupByMonth, setGroupByMonth] = useState(() => initialViewMemory?.groupByMonth ?? false)
  const [sortBy, setSortBy] = useState<'date' | 'amount'>(() => initialViewMemory?.sortBy ?? 'date')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(() => initialViewMemory?.sortDirection ?? 'desc')
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const { accountAccess } = useAccountAccess(accountEmail)
  const { locale, t } = useI18n()
  useBodyScrollLock(mobileFiltersOpen)

  const loadDashboard = useCallback(async () => {
    if (!currentCompany) {
      setLoading(false)
      return
    }

    const memoryKey = `dashboard:${currentCompany.id}`
    const cached = getAppDataMemory<DashboardMemory>(memoryKey)
    setRefreshFailed(false)
    if (cached) {
      setIncomes(cached.value.incomes)
      setExpenses(cached.value.expenses)
      setTimeEntries(cached.value.timeEntries)
      setLoading(false)
      setRefreshing(true)
    } else {
      setLoading(true)
    }

    try {
      const [snapshotIncomeRes, snapshotExpenseRes, timeRes] = await Promise.all([
        supabase.from('incomes').select(dashboardFinancialColumns).eq('company_id', currentCompany.id).order('date', { ascending: false }),
        supabase.from('expenses').select(dashboardFinancialColumns).eq('company_id', currentCompany.id).order('date', { ascending: false }),
        supabase.from('time_entries').select(dashboardTimeEntryColumns).eq('company_id', currentCompany.id).order('date', { ascending: false }),
      ])

      const legacyProjectionNeeded = isMissingDashboardSnapshotColumns(snapshotIncomeRes.error) || isMissingDashboardSnapshotColumns(snapshotExpenseRes.error)
      let incomeData = snapshotIncomeRes.data as unknown as Income[] | null
      let expenseData = snapshotExpenseRes.data as unknown as Expense[] | null
      let incomeError = snapshotIncomeRes.error
      let expenseError = snapshotExpenseRes.error
      if (legacyProjectionNeeded) {
        const [legacyIncomeRes, legacyExpenseRes] = await Promise.all([
          supabase.from('incomes').select(dashboardLegacyFinancialColumns).eq('company_id', currentCompany.id).order('date', { ascending: false }),
          supabase.from('expenses').select(dashboardLegacyFinancialColumns).eq('company_id', currentCompany.id).order('date', { ascending: false }),
        ])
        incomeData = legacyIncomeRes.data as unknown as Income[] | null
        expenseData = legacyExpenseRes.data as unknown as Expense[] | null
        incomeError = legacyIncomeRes.error
        expenseError = legacyExpenseRes.error
      }

      if (incomeError) throw incomeError
      if (expenseError) throw expenseError
      if (timeRes.error) throw timeRes.error

      const nextMemory: DashboardMemory = {
        incomes: (incomeData ?? []).map((item) => ({ ...item, amount: Number(item.amount) })),
        expenses: (expenseData ?? []).map((item) => ({ ...item, amount: Number(item.amount) })),
        timeEntries: (timeRes.data ?? []).map((item) => ({ ...item, hours: Number(item.hours) })),
      }
      setAppDataMemory(memoryKey, nextMemory)
      setIncomes(nextMemory.incomes)
      setExpenses(nextMemory.expenses)
      setTimeEntries(nextMemory.timeEntries)
    } catch (error) {
      console.error('Failed to load dashboard data:', error)
      setRefreshFailed(Boolean(cached))
      if (!cached) {
        setIncomes([])
        setExpenses([])
        setTimeEntries([])
      }
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [currentCompany, supabase])

  useEffect(() => {
    loadDashboard()
  }, [loadDashboard])

  useEffect(() => {
    if (!attentionCompanyId) return
    let cancelled = false
    let inFlight = false
    let lastStartedAt = 0
    const companyId = attentionCompanyId
    const refreshAttention = () => {
      if (cancelled || inFlight || Date.now() - lastStartedAt < 1500) return
      inFlight = true
      lastStartedAt = Date.now()
      void fetch(`/api/dashboard/attention?companyId=${encodeURIComponent(companyId)}`, { cache: 'no-store' })
        .then(async (response) => {
          if (!response.ok) throw new Error('attention_unavailable')
          const payload = await response.json() as { status?: string; items?: DashboardAttentionItem[] }
          if (!Array.isArray(payload.items) || !['ok', 'partial'].includes(payload.status ?? '')) throw new Error('attention_invalid_response')
          if (!cancelled) setAttention({ scope: companyId, status: payload.status === 'partial' ? 'partial' : 'loaded', items: payload.items })
        })
        .catch(() => {
          if (!cancelled) setAttention({ scope: companyId, status: 'error', items: [] })
        })
        .finally(() => { inFlight = false })
    }
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshAttention()
    }

    refreshAttention()
    window.addEventListener('focus', refreshAttention)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refreshAttention)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [attentionCompanyId, attentionRetryKey])

  useEffect(() => {
    const loadAccountEmail = async () => {
      const { data } = await supabase.auth.getUser()
      setAccountEmail(data.user?.email ?? null)
    }

    void loadAccountEmail()
  }, [supabase])

  useEffect(() => {
    if (!currentCompany) return
    setAppViewMemory<DashboardViewMemory>(`dashboard-view:${currentCompany.id}`, {
      periodPreset,
      filterFromDate,
      filterToDate,
      groupByMonth,
      sortBy,
      sortDirection,
    })
  }, [currentCompany, filterFromDate, filterToDate, groupByMonth, periodPreset, sortBy, sortDirection])

  if (companyLoading || loading) {
    return (
      <PageContainer>
        <PageHeader title={t('dashboard.title')} description={t('dashboard.loading')} />
        <LoadingSkeleton />
      </PageContainer>
    )
  }

  if (!currentCompany) {
    return (
      <PageContainer>
        <PageHeader title={t('dashboard.title')} description={t('dashboard.noWorkspace')} />
        <EmptyState
          icon={Building2}
          title={t('common.noWorkspaceSelected')}
          description={t('dashboard.noWorkspace')}
          action={{ label: t('common.goToOnboarding'), onClick: () => router.push('/onboarding') }}
        />
      </PageContainer>
    )
  }

  const currency = currentCompany.currency ?? 'USD'
  const planLabel = accountAccess.plan === 'pro' ? 'Pro' : 'Free'
  const getDisplayAmount = (item: Income | Expense) => {
    const savedWorkspaceCurrency = normalizeCurrencyCode(item.workspace_currency ?? currency)
    if (savedWorkspaceCurrency !== normalizeCurrencyCode(currency)) return null
    return getSavedAmountInWorkspaceCurrency({
      amount: Number(item.amount),
      transactionCurrency: item.currency,
      workspaceCurrency: savedWorkspaceCurrency,
      savedWorkspaceAmount: item.workspace_amount,
    })
  }

  const formatMoney = (value: number) => formatCurrency(value, currency)
  const formatRecordMoney = (item: Income | Expense) => {
    if (item.workspace_amount !== null && item.workspace_amount !== undefined) {
      return formatCurrency(Number(item.workspace_amount), item.workspace_currency ?? currency)
    }
    if (normalizeCurrencyCode(item.currency) === normalizeCurrencyCode(currency)) return formatMoney(Number(item.amount))
    return `${formatCurrency(Number(item.amount), item.currency)} · ${t('currencySnapshot.noSnapshot')}`
  }
  const formatHours = (hoursValue: number) => {
    const totalMinutes = Math.round(Math.max(0, hoursValue) * 60)
    const days = Math.floor(totalMinutes / 1440)
    const hours = Math.floor((totalMinutes % 1440) / 60)
    const minutes = totalMinutes % 60
    const parts = []

    if (days > 0) parts.push(`${days}d`)
    if (hours > 0) parts.push(`${hours}h`)
    if (minutes > 0 || parts.length === 0) parts.push(`${minutes}m`)

    return parts.join(' ')
  }

  const filterByDate = <T extends { date: string }>(items: T[]) =>
    items.filter((item) => (!filterFromDate || item.date >= filterFromDate) && (!filterToDate || item.date <= filterToDate))

  const periodIncomes = filterByDate(incomes)
  const periodExpenses = filterByDate(expenses)
  const periodTimeEntries = filterByDate(timeEntries)
  const totalHours = periodTimeEntries.reduce((sum, item) => sum + Number(item.hours), 0)
  const openingIncome = incomes
    .filter((item) => Boolean(filterFromDate) && item.date < filterFromDate)
    .reduce((sum, item) => sum + (getDisplayAmount(item) ?? 0), 0)
  const openingExpenses = expenses
    .filter((item) => Boolean(filterFromDate) && item.date < filterFromDate)
    .reduce((sum, item) => sum + (getDisplayAmount(item) ?? 0), 0)
  const openingBalance = openingIncome - openingExpenses
  const periodIncome = periodIncomes.reduce((sum, item) => sum + (getDisplayAmount(item) ?? 0), 0)
  const periodExpense = periodExpenses.reduce((sum, item) => sum + (getDisplayAmount(item) ?? 0), 0)
  const unconvertedRecordCount = [...incomes, ...expenses].filter((item) => getDisplayAmount(item) === null).length
  const periodResult = periodIncome - periodExpense
  const closingBalance = openingBalance + periodResult
  const attentionDisplayState = getDashboardAttentionDisplayState({
    workspaceId: currentCompany.id,
    scope: attention.scope,
    status: attention.status,
    items: attention.items,
  })
  const retryAttention = () => {
    setAttention({ scope: currentCompany.id, status: 'loading', items: [] })
    setAttentionRetryKey((current) => current + 1)
  }

  const sortedIncomes = periodIncomes.sort((left, right) => {
    const leftValue = sortBy === 'date' ? new Date(left.date).getTime() : Number(left.amount)
    const rightValue = sortBy === 'date' ? new Date(right.date).getTime() : Number(right.amount)
    return sortDirection === 'asc' ? leftValue - rightValue : rightValue - leftValue
  })

  const sortedExpenses = periodExpenses.sort((left, right) => {
    const leftValue = sortBy === 'date' ? new Date(left.date).getTime() : Number(left.amount)
    const rightValue = sortBy === 'date' ? new Date(right.date).getTime() : Number(right.amount)
    return sortDirection === 'asc' ? leftValue - rightValue : rightValue - leftValue
  })

  const sortedTimeEntries = periodTimeEntries.sort((left, right) => {
    const leftValue = new Date(left.date).getTime()
    const rightValue = new Date(right.date).getTime()
    return sortDirection === 'asc' ? leftValue - rightValue : rightValue - leftValue
  })

  const formatMonthHeading = (date: string) =>
    new Date(`${date.slice(0, 7)}-01T00:00:00`).toLocaleDateString(getIntlLocale(locale), { month: 'long', year: 'numeric' })

  const renderGrouped = <T extends { id: string; date: string }>(
    items: T[],
    renderItem: (item: T) => React.ReactNode,
    empty: string,
  ) => {
    if (items.length === 0) return <p className="text-muted-foreground">{empty}</p>

    if (!groupByMonth) {
      return items.slice(0, 6).map(renderItem)
    }

    const groups = items.reduce<Record<string, T[]>>((acc, item) => {
      const month = item.date.slice(0, 7)
      acc[month] = [...(acc[month] ?? []), item]
      return acc
    }, {})

    return Object.entries(groups).map(([month, groupItems]) => (
      <div key={month} className="space-y-2">
        <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{formatMonthHeading(`${month}-01`)}</p>
        {groupItems.slice(0, 6).map(renderItem)}
      </div>
    ))
  }

  return (
    <PageContainer>
      <PageHeader title={t('dashboard.title')} description={`${currentCompany.name} · ${currency}`}>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-700">
          {t('billing.planSuffix').replace('{plan}', planLabel)}
        </span>
      </PageHeader>
      {refreshing && <p role="status" className="mb-3 text-xs text-slate-500">{t('app.refreshingData')}</p>}
      {refreshFailed && <p role="status" className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{t('app.refreshFailed')}</p>}
      <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 md:hidden">
        <label className="min-w-0 space-y-1 text-sm">
          <span className="text-slate-600">{t('dashboard.periodPreset')}</span>
          <AppSelect value={periodPreset} onChange={(value) => { const next = value as PeriodPreset; setPeriodPreset(next); const range = getPeriodRange(next); if (range) { setFilterFromDate(range.from); setFilterToDate(range.to) } }} options={[{ value:'all', label:t('dashboard.periodAllTime') },{ value:'this_month', label:t('dashboard.periodThisMonth') },{ value:'last_month', label:t('dashboard.periodLastMonth') },{ value:'this_year', label:t('dashboard.periodThisYear') },{ value:'custom', label:t('dashboard.periodCustom') }]} />
        </label>
        <Button type="button" variant="outline" onClick={() => setMobileFiltersOpen(true)} aria-label={t('common.filters')}><Filter />{t('common.filters')}</Button>
      </div>
      <div className="mb-6 hidden min-w-0 gap-2 rounded-lg border border-slate-200 bg-white p-3 md:grid md:grid-cols-2 lg:grid-cols-[minmax(150px,0.75fr)_minmax(160px,1fr)_minmax(160px,1fr)_auto_auto_auto]">
        <label className="min-w-0 space-y-1 text-sm">
          <span className="text-slate-600">{t('dashboard.periodPreset')}</span>
          <AppSelect
            value={periodPreset}
            onChange={(value) => {
              const nextPreset = value as PeriodPreset
              setPeriodPreset(nextPreset)
              const range = getPeriodRange(nextPreset)
              if (range) {
                setFilterFromDate(range.from)
                setFilterToDate(range.to)
              }
            }}
            options={[
              { value: 'all', label: t('dashboard.periodAllTime') },
              { value: 'this_month', label: t('dashboard.periodThisMonth') },
              { value: 'last_month', label: t('dashboard.periodLastMonth') },
              { value: 'this_year', label: t('dashboard.periodThisYear') },
              { value: 'custom', label: t('dashboard.periodCustom') },
            ]}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-slate-600">{t('dashboard.filterFrom')}</span>
          <input type="date" value={filterFromDate} onChange={(event) => { setFilterFromDate(event.target.value); setPeriodPreset('custom') }} className="w-full rounded-md border px-3 py-2" />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-slate-600">{t('dashboard.filterTo')}</span>
          <input type="date" value={filterToDate} onChange={(event) => { setFilterToDate(event.target.value); setPeriodPreset('custom') }} className="w-full rounded-md border px-3 py-2" />
        </label>
        <AppSelect
          value={groupByMonth ? 'month' : 'none'}
          onChange={(value) => setGroupByMonth(value === 'month')}
          options={[
            { value: 'none', label: t('common.noMonthGrouping') },
            { value: 'month', label: t('common.groupByMonth') },
          ]}
          className="self-end"
        />
        <AppSelect
          value={sortBy}
          onChange={(value) => setSortBy(value as 'date' | 'amount')}
          options={[
            { value: 'date', label: t('common.sortDate') },
            { value: 'amount', label: t('common.sortAmount') },
          ]}
          className="self-end"
        />
        <AppSelect
          value={sortDirection}
          onChange={(value) => setSortDirection(value as 'asc' | 'desc')}
          options={[
            { value: 'desc', label: t('common.descending') },
            { value: 'asc', label: t('common.ascending') },
          ]}
          className="self-end"
        />
      </div>
      {mobileFiltersOpen && <div className="fixed inset-0 z-[80] bg-slate-950/40 md:hidden" onClick={() => setMobileFiltersOpen(false)}><section role="dialog" aria-modal="true" aria-label={t('common.filters')} className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-xl bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{t('common.filters')}</h2><Button type="button" size="icon" variant="ghost" onClick={() => setMobileFiltersOpen(false)} aria-label={t('common.cancel')}><X /></Button></div><div className="grid gap-4"><label className="space-y-1 text-sm"><span className="text-slate-600">{t('dashboard.filterFrom')}</span><input type="date" value={filterFromDate} onChange={(event) => { setFilterFromDate(event.target.value); setPeriodPreset('custom') }} className="w-full rounded-md border px-3 py-2 text-base" /></label><label className="space-y-1 text-sm"><span className="text-slate-600">{t('dashboard.filterTo')}</span><input type="date" value={filterToDate} onChange={(event) => { setFilterToDate(event.target.value); setPeriodPreset('custom') }} className="w-full rounded-md border px-3 py-2 text-base" /></label><label className="space-y-1 text-sm"><span className="text-slate-600">{t('common.groupByMonth')}</span><AppSelect value={groupByMonth ? 'month':'none'} onChange={(value) => setGroupByMonth(value === 'month')} options={[{value:'none',label:t('common.noMonthGrouping')},{value:'month',label:t('common.groupByMonth')}]} /></label><label className="space-y-1 text-sm"><span className="text-slate-600">{t('common.sortDate')}</span><AppSelect value={sortBy} onChange={(value) => setSortBy(value as 'date'|'amount')} options={[{value:'date',label:t('common.sortDate')},{value:'amount',label:t('common.sortAmount')}]} /></label><label className="space-y-1 text-sm"><span className="text-slate-600">{t('common.descending')}</span><AppSelect value={sortDirection} onChange={(value) => setSortDirection(value as 'asc'|'desc')} options={[{value:'desc',label:t('common.descending')},{value:'asc',label:t('common.ascending')}]} /></label><Button type="button" onClick={() => setMobileFiltersOpen(false)}>{t('common.apply')}</Button></div></section></div>}
      {unconvertedRecordCount > 0 && <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{t('currencySnapshot.incompleteTotal').replace('{count}', String(unconvertedRecordCount))}</p>}
      <div className="grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-5">
        <div className="rounded-lg bg-card p-3 sm:p-6">
          <h3 className="text-sm font-medium text-slate-500">{t('dashboard.openingBalance')}</h3>
          <p className={`mt-2 break-words text-xl sm:text-2xl ${openingBalance < 0 ? 'text-red-600' : ''}`}>{formatMoney(openingBalance)}</p>
        </div>
        <div className="rounded-lg bg-card p-3 sm:p-6">
          <h3 className="text-sm font-medium text-slate-500">{t('dashboard.periodIncome')}</h3>
          <p className="mt-2 break-words text-xl text-green-600 sm:text-2xl">{formatMoney(periodIncome)}</p>
        </div>
        <div className="rounded-lg bg-card p-3 sm:p-6">
          <h3 className="text-sm font-medium text-slate-500">{t('dashboard.periodExpenses')}</h3>
          <p className="mt-2 break-words text-xl text-red-600 sm:text-2xl">{formatMoney(periodExpense)}</p>
        </div>
        <div className="rounded-lg bg-card p-3 sm:p-6">
          <h3 className="text-sm font-medium text-slate-500">{t('dashboard.periodResult')}</h3>
          <p className={`mt-2 break-words text-xl sm:text-2xl ${periodResult >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatMoney(periodResult)}</p>
        </div>
        <div className="col-span-2 rounded-lg border-2 border-slate-900 bg-card p-3 sm:col-span-1 sm:p-6">
          <h3 className="text-sm font-medium text-slate-500">{t('dashboard.closingBalance')}</h3>
          <p className={`mt-2 break-words text-xl font-semibold sm:text-2xl ${closingBalance >= 0 ? 'text-green-700' : 'text-red-700'}`}>{formatMoney(closingBalance)}</p>
        </div>
      </div>

      <div className="mt-4 rounded-lg bg-card p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-slate-500">{t('dashboard.totalTime')}</h3>
          <p className="text-lg font-semibold">{formatHours(totalHours)}</p>
        </div>
      </div>

      {currentCompany.type === 'business' && attentionDisplayState === 'loading' && <p role="status" className="my-4 text-sm text-slate-500">{t('dashboard.attention.loading')}</p>}
      {currentCompany.type === 'business' && attentionDisplayState === 'error' && <div role="alert" className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
        <span>{t('dashboard.attention.error')}</span>
        <Button type="button" variant="outline" onClick={retryAttention}><RotateCw aria-hidden="true" />{t('dashboard.attention.retry')}</Button>
      </div>}
      {currentCompany.type === 'business' && attentionDisplayState === 'partial' && <div role="status" className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
        <span>{t('dashboard.attention.partial')}</span>
        <Button type="button" variant="outline" onClick={retryAttention}><RotateCw aria-hidden="true" />{t('dashboard.attention.retry')}</Button>
      </div>}
      {currentCompany.type === 'business' && (attentionDisplayState === 'issues' || attentionDisplayState === 'issues_partial') && <section aria-labelledby="dashboard-attention-title" className="mt-8 rounded-lg border border-amber-200 bg-white p-4 sm:p-5">
        <div className="mb-3 flex min-w-0 items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id="dashboard-attention-title" className="font-semibold">{t('dashboard.attention.title')}</h2>
            <p className="text-sm text-slate-600">{t('dashboard.attention.description')}</p>
          </div>
          {attentionDisplayState === 'issues_partial' && <Button type="button" variant="outline" onClick={retryAttention}><RotateCw aria-hidden="true" />{t('dashboard.attention.retry')}</Button>}
        </div>
        {attentionDisplayState === 'issues_partial' && <p role="status" className="mb-3 text-sm text-slate-600">{t('dashboard.attention.partial')}</p>}
        <ul className="divide-y divide-slate-100">
                {attention.items.map((item) => {
                  const action = item.type === 'overdue_invoices' || item.type === 'low_stock_products' ? 'view' : 'fix'
                  return <li key={item.type} className="flex min-w-0 flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium">{t(`dashboard.attention.${item.type}`)} <span className="text-slate-500">({item.count.toLocaleString(locale)})</span></p>
                      <p className="break-words text-sm text-slate-600">{t(`dashboard.attention.${item.type}.message`).replace('{count}', item.count.toLocaleString(locale))}</p>
                    </div>
                    <Link href={item.href} className="shrink-0"><Button variant="outline">{t(`dashboard.attention.${action}`)}</Button></Link>
                  </li>
                })}
        </ul>
      </section>}

      {currentCompany.type === 'business' && (
        <div className="mt-8">
          <h2 className="mb-3 text-lg font-semibold">{t('dashboard.businessTools')}</h2>
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            <Link href="/app/employees" className="rounded-lg border bg-white p-3 transition hover:border-slate-400 hover:shadow-sm sm:p-4"><Users className="mb-2 h-5 w-5 text-blue-600 sm:mb-3" /><p className="font-medium">{t('nav.employees')}</p><p className="mt-1 hidden text-sm text-slate-500 sm:block">{t('dashboard.employeesLink')}</p></Link>
            <Link href="/app/shifts" className="rounded-lg border bg-white p-3 transition hover:border-slate-400 hover:shadow-sm sm:p-4"><CalendarDays className="mb-2 h-5 w-5 text-violet-600 sm:mb-3" /><p className="font-medium">{t('nav.shifts')}</p><p className="mt-1 hidden text-sm text-slate-500 sm:block">{t('dashboard.shiftsLink')}</p></Link>
            <Link href="/app/products" className="rounded-lg border bg-white p-3 transition hover:border-slate-400 hover:shadow-sm sm:p-4"><Package className="mb-2 h-5 w-5 text-emerald-600 sm:mb-3" /><p className="font-medium">{t('nav.products')}</p><p className="mt-1 hidden text-sm text-slate-500 sm:block">{t('dashboard.productsLink')}</p></Link>
            <Link href="/app/inventory" className="rounded-lg border bg-white p-3 transition hover:border-slate-400 hover:shadow-sm sm:p-4"><Boxes className="mb-2 h-5 w-5 text-amber-600 sm:mb-3" /><p className="font-medium">{t('nav.inventory')}</p><p className="mt-1 hidden text-sm text-slate-500 sm:block">{t('dashboard.inventoryLink')}</p></Link>
          </div>
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
        <details className="group rounded-lg bg-card p-4 md:block md:p-6">
          <summary className="cursor-pointer font-semibold md:hidden">{t('dashboard.recentIncome')}</summary>
          <div className="hidden pt-4 group-open:block md:block md:pt-0">
          <h3 className="mb-4 hidden text-lg font-semibold md:block">{t('dashboard.recentIncome')}</h3>
          {renderGrouped(sortedIncomes, (income) => (
            <div key={income.id} className="flex justify-between border-b py-2">
              <span>{income.description}</span>
              <span>{formatRecordMoney(income)}</span>
            </div>
          ), t('dashboard.noIncome'))}
          <Link href="/app/income" className="mt-4 block text-center text-sm font-medium text-primary hover:underline">
            {t('dashboard.viewAllIncome')}
          </Link>
          </div>
        </details>
        <details className="group rounded-lg bg-card p-4 md:block md:p-6">
          <summary className="cursor-pointer font-semibold md:hidden">{t('dashboard.recentExpenses')}</summary>
          <div className="hidden pt-4 group-open:block md:block md:pt-0">
          <h3 className="mb-4 hidden text-lg font-semibold md:block">{t('dashboard.recentExpenses')}</h3>
          {renderGrouped(sortedExpenses, (expense) => (
            <div key={expense.id} className="flex justify-between border-b py-2">
              <span>{expense.description}</span>
              <span>{formatRecordMoney(expense)}</span>
            </div>
          ), t('dashboard.noExpenses'))}
          <Link href="/app/expenses" className="mt-4 block text-center text-sm font-medium text-primary hover:underline">
            {t('dashboard.viewAllExpenses')}
          </Link>
          </div>
        </details>
        <details className="group rounded-lg bg-card p-4 md:block md:p-6">
          <summary className="cursor-pointer font-semibold md:hidden">{t('dashboard.recentTime')}</summary>
          <div className="hidden pt-4 group-open:block md:block md:pt-0">
          <h3 className="mb-4 hidden text-lg font-semibold md:block">{t('dashboard.recentTime')}</h3>
          {renderGrouped(sortedTimeEntries, (entry) => (
            <div key={entry.id} className="flex justify-between border-b py-2">
              <span>{entry.description}</span>
              <span>{formatHours(Number(entry.hours))}</span>
            </div>
          ), t('dashboard.noTime'))}
          </div>
        </details>
      </div>
    </PageContainer>
  )
}
