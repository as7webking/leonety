import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useI18n } from '@/contexts/i18n-context'
import { ArrowRightLeft, Copy, Edit, Ellipsis, Trash2, TriangleAlert, Search, SlidersHorizontal, Wrench } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { FINANCE_PAGE_SIZES, formatHistoricalRateDetail, getFinanceDatePreset, getFinanceDatePresetRange, isValidOptionalDateRange, type FinanceDatePreset } from '@/lib/finance-ui'
import type { Locale } from '@/lib/i18n-shared'
import { cn } from '@/lib/utils'

export const FINANCE_PAGE_SIZE = 25

export function FinanceAuditTimes({ record, locale }: {
  record: { created_at: string | null; updated_at?: string | null }
  locale: string
}) {
  const { t } = useI18n()
  const format = new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit',
    minute: '2-digit', second: '2-digit', timeZoneName: 'shortOffset',
  })
  return (
    <dl className="col-span-full flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
      {([['workspaces.createdAt', record.created_at], ['finance.modifiedAt', record.updated_at]] as const)
        .map(([label, value]) => value && Number.isFinite(Date.parse(value)) ? (
          <div className="flex flex-wrap gap-x-1" key={label}>
            <dt>{t(label)}:</dt>
            <dd><time dateTime={value}>{format.format(new Date(value))}</time></dd>
          </div>
        ) : null)}
    </dl>
  )
}

interface FinanceSearchInputProps {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder: string
}

export function FinanceSearchInput({ value, onChange, label, placeholder }: FinanceSearchInputProps) {
  return (
    <label className="relative block w-full lg:w-64">
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-md border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      />
    </label>
  )
}

interface FinanceToolbarProps {
  compact?: boolean
  filtersLabel: string
  sortingLabel?: string
  utilitiesLabel: string
  primaryAction?: ReactNode
  filters?: ReactNode
  sorting?: ReactNode
  utilities?: ReactNode
  alwaysVisibleFilters?: ReactNode
}

export function FinanceToolbar({ compact, filtersLabel, sortingLabel, utilitiesLabel, primaryAction, filters, sorting, utilities, alwaysVisibleFilters }: FinanceToolbarProps) {
  const disclosureRefs = useRef<Array<HTMLDetailsElement | null>>([])

  useLayoutEffect(() => {
    if (compact) return
    const media = window.matchMedia('(min-width: 1024px)')
    const syncDisclosureState = () => {
      for (const disclosure of disclosureRefs.current) {
        if (disclosure) disclosure.open = media.matches
      }
    }
    syncDisclosureState()
    media.addEventListener('change', syncDisclosureState)
    return () => media.removeEventListener('change', syncDisclosureState)
  }, [compact])

  if (compact) return (
    <section aria-label={filtersLabel} className="relative mb-3 flex min-w-0 flex-wrap items-center gap-2">
      {filters}
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">
        {sorting}
        {utilities}
      </div>
    </section>
  )

  return (
    <section className="mb-5 space-y-3" aria-label={filtersLabel}>
      {primaryAction && <div className="flex justify-end">{primaryAction}</div>}
      {alwaysVisibleFilters && <div className="rounded-md border border-slate-200 bg-white p-3" aria-label={filtersLabel}>{alwaysVisibleFilters}</div>}
      <div className="grid grid-cols-2 gap-2 lg:block lg:space-y-3">
        {filters && (
          <details ref={(element) => { disclosureRefs.current[0] = element }} className="group rounded-md border border-slate-200 bg-white open:col-span-2 lg:border-0 lg:bg-transparent">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-slate-700 lg:hidden">
              <SlidersHorizontal className="h-4 w-4" />
              {filtersLabel}
            </summary>
            <div className="grid min-w-0 gap-2 border-t border-slate-200 p-3 [&>*]:max-w-full lg:flex lg:flex-wrap lg:items-center lg:gap-2 lg:border-0 lg:p-0">
              <span className="hidden text-xs font-semibold uppercase text-slate-500 lg:inline">{filtersLabel}</span>
              {filters}
            </div>
          </details>
        )}
        {sorting && (
          <details ref={(element) => { disclosureRefs.current[1] = element }} className="group rounded-md border border-slate-200 bg-white open:col-span-2 lg:border-0 lg:bg-transparent">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-slate-700 lg:hidden">
              <SlidersHorizontal className="h-4 w-4" />
              {sortingLabel}
            </summary>
            <div className="grid min-w-0 gap-2 border-t border-slate-200 p-3 [&>*]:max-w-full lg:flex lg:flex-wrap lg:items-center lg:gap-2 lg:border-0 lg:p-0">
              <span className="hidden text-xs font-semibold uppercase text-slate-500 lg:inline">{sortingLabel}</span>
              {sorting}
            </div>
          </details>
        )}
        {utilities && (
          <details ref={(element) => { disclosureRefs.current[2] = element }} className="group col-span-2 rounded-md border border-slate-200 bg-white open:col-span-2 lg:border-0 lg:bg-transparent">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-slate-700 lg:hidden">
              <Wrench className="h-4 w-4" />
              {utilitiesLabel}
            </summary>
            <div className="grid min-w-0 gap-2 border-t border-slate-200 p-3 [&>*]:max-w-full lg:flex lg:min-w-0 lg:flex-wrap lg:items-center lg:gap-2 lg:border-y lg:bg-slate-50/70 lg:px-3 lg:py-3">
              <h2 className="hidden shrink-0 text-xs font-semibold uppercase text-slate-500 lg:block">{utilitiesLabel}</h2>
              {utilities}
            </div>
          </details>
        )}
      </div>
    </section>
  )
}

interface FinanceDateFiltersProps {
  fromDate: string
  toDate: string
  onFromDateChange: (value: string) => void
  onToDateChange: (value: string) => void
  locale: Locale
  fromLabel: string
  toLabel: string
  presetLabel: string
  presetLabels: Record<Exclude<FinanceDatePreset, 'custom'> | 'custom', string>
  invalidRangeLabel: string
}

export function FinanceDateFilters({ fromDate, toDate, onFromDateChange, onToDateChange, locale, fromLabel, toLabel, presetLabel, presetLabels, invalidRangeLabel }: FinanceDateFiltersProps) {
  const validRange = isValidOptionalDateRange(fromDate, toDate)
  const preset = getFinanceDatePreset(fromDate, toDate)
  const dateInputClass = 'h-10 min-w-0 w-full rounded-md border border-slate-200 bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

  const updatePreset = (value: string) => {
    if (value === 'custom') return
    const range = getFinanceDatePresetRange(value as Exclude<FinanceDatePreset, 'custom'>)
    onFromDateChange(range.fromDate)
    onToDateChange(range.toDate)
  }

  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(10rem,0.8fr)_minmax(10rem,1fr)_minmax(10rem,1fr)]">
      <label className="grid min-w-0 gap-1 text-sm font-medium text-slate-700">
        <span>{presetLabel}</span>
        <select value={preset} onChange={(event) => updatePreset(event.target.value)} className={dateInputClass}>
          {(['thisMonth', 'lastMonth', 'thisYear', 'all', 'custom'] as const).map((value) => <option key={value} value={value}>{presetLabels[value]}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium text-slate-700">
        <span>{fromLabel}</span>
        <input type="date" lang={locale} value={fromDate} onChange={(event) => onFromDateChange(event.target.value)} className={dateInputClass} aria-invalid={!validRange} />
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium text-slate-700">
        <span>{toLabel}</span>
        <input type="date" lang={locale} value={toDate} onChange={(event) => onToDateChange(event.target.value)} className={dateInputClass} aria-invalid={!validRange} />
      </label>
      {!validRange && <p role="alert" className="text-sm text-red-700 sm:col-span-2 lg:col-span-3">{invalidRangeLabel}</p>}
    </div>
  )
}

interface FinanceListShellProps {
  titleLabel: string
  categoryLabel: string
  dateLabel: string
  amountLabel: string
  selectionLabel?: string
  selectPage?: ReactNode
  actionsLabel: string
  children: ReactNode
}

export function FinanceListShell({ titleLabel, categoryLabel, dateLabel, amountLabel, selectionLabel, selectPage, actionsLabel, children }: FinanceListShellProps) {
  return (
    <div className={cn('overflow-hidden rounded-md border border-slate-200 bg-white', selectionLabel ? 'finance-list-grid-with-selection' : 'finance-list-grid-no-selection')}>
      <div className={cn('finance-list-header flex items-center justify-end border-b bg-slate-50 px-3 text-xs font-semibold text-slate-600 lg:grid lg:min-h-11 lg:px-4', selectionLabel ? 'finance-list-grid-with-selection' : 'finance-list-grid-no-selection', !selectPage && 'hidden')}>
        <span className="hidden lg:block">{titleLabel}</span>
        <span className="hidden lg:block">{categoryLabel}</span>
        <span className="hidden lg:block">{dateLabel}</span>
        <span className="hidden text-right lg:block">{amountLabel}</span>
        <span className="hidden text-center lg:block">{actionsLabel}</span>
        {selectionLabel && <div className="flex justify-center">{selectPage ?? <span className="sr-only">{selectionLabel}</span>}</div>}
      </div>
      <div className="divide-y divide-slate-200">{children}</div>
    </div>
  )
}

interface FinanceListRowProps {
  title: string
  description?: string | null
  category?: ReactNode
  date: ReactNode
  amount: ReactNode
  amountDetail?: ReactNode
  conversionRate?: {
    rate: number | string | null | undefined
    source: string | null | undefined
    rateDate: string | null | undefined
    fromCurrency: string
    toCurrency: string
    locale: string
    label: string
  }
  conversionStatus?: { label: string; detail: string }
  badge?: ReactNode
  selection?: ReactNode
  actions?: ReactNode
  className?: string
}

export function FinanceListRow({ title, description, category, date, amount, amountDetail, conversionRate, conversionStatus, badge, selection, actions, className }: FinanceListRowProps) {
  const [conversionDetailsOpen, setConversionDetailsOpen] = useState(false)
  const conversionDetailsId = useId()
  const conversionRateText = conversionRate ? formatHistoricalRateDetail(conversionRate) : null

  return (
    <article className={cn('finance-list-grid min-h-14 min-w-0 gap-y-1 px-3 py-2 text-sm hover:bg-slate-50 has-[:checked]:bg-blue-50/60 lg:px-4 lg:py-1.5', selection ? 'finance-list-grid-with-selection' : 'finance-list-grid-no-selection', className)}>
      <div className="min-w-0">
        <div className="flex min-w-0 items-start gap-2">
          {badge}
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-medium text-slate-950">{title}</p>
            {description && description !== title && <p className="text-xs leading-4 text-slate-500">{description}</p>}
          </div>
        </div>
      </div>
      <div className="min-w-0 text-slate-600 [overflow-wrap:anywhere]">{category}</div>
      <div className="tabular-nums text-slate-600">{date}</div>
      <div className="grid min-w-0 max-w-full grid-cols-1 gap-y-1 text-right">
        <div className="min-w-0 max-w-full overflow-x-auto whitespace-nowrap font-semibold leading-5 tabular-nums text-slate-950">
          {amount}
        </div>
        {conversionStatus && <button
          type="button"
          aria-label={conversionStatus.label}
          aria-expanded={conversionDetailsOpen}
          aria-controls={conversionDetailsId}
          onClick={() => setConversionDetailsOpen((open) => !open)}
          className="flex min-h-11 max-w-full items-center justify-end gap-1 rounded-md bg-amber-50 px-2 text-xs font-medium leading-4 text-amber-900 lg:min-h-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 lg:justify-end"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{conversionStatus.label}</span>
        </button>}
        {conversionStatus && <p id={conversionDetailsId} role="note" hidden={!conversionDetailsOpen} className="min-w-0 whitespace-normal break-words text-left text-xs leading-4 text-amber-800 lg:text-right">{conversionStatus.detail}</p>}
        {amountDetail && <div className="min-w-0 max-w-full overflow-x-auto whitespace-nowrap text-xs leading-4 tabular-nums text-slate-600">{amountDetail}</div>}
        {conversionRateText && <div className="min-w-0 max-w-full whitespace-normal break-words text-xs leading-4 text-slate-500 [overflow-wrap:anywhere]">{conversionRateText}</div>}
      </div>
      <div className={cn('flex min-w-0 flex-wrap items-center justify-start gap-2 lg:flex-nowrap lg:justify-center', !selection && 'finance-list-actions-without-selection')}>{actions}</div>
      {selection && <div className="flex min-h-10 items-center justify-start lg:justify-center">{selection}</div>}
    </article>
  )
}

export function FinanceSelectionBar({ checked, partial, onCheckedChange, selectVisibleLabel }: {
  checked: boolean
  partial: boolean
  onCheckedChange: (checked: boolean) => void
  selectVisibleLabel: string
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium" title={selectVisibleLabel}>
      <span className="lg:sr-only">{selectVisibleLabel}</span>
      <span className="grid size-11 place-items-center">
        <input type="checkbox" ref={input => { if (input) input.indeterminate = partial && !checked }}
          checked={checked} onChange={(event) => onCheckedChange(event.target.checked)}
          className="size-4 accent-blue-700 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2" />
      </span>
    </label>
  )
}

export function FinanceRowActions({ title, onEdit, onDuplicate, onDelete, transactions }: {
  title: string
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
  transactions?: boolean
}) {
  const { t } = useI18n()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const item = 'flex min-h-11 w-full items-center gap-2 rounded px-3 text-left hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 lg:min-h-9'
  return (
    <>
      <Button ref={trigger} type="button" variant="ghost" size="icon" popoverTarget={id}
        title={t('finance.actions')} aria-label={`${t('finance.actions')}: ${title}`}>
        <Ellipsis />
      </Button>
      <div id={id} popover="auto" role="group" aria-label={t('finance.actions')}
        className="fixed inset-auto m-0 max-h-[90dvh] w-56 max-w-[94vw] overflow-auto rounded-md border border-slate-200 bg-white p-1 text-sm text-slate-800 shadow-lg [overflow-wrap:anywhere]"
        onToggle={event => {
          const panel = event.currentTarget
          if (!panel.matches(':popover-open') || !trigger.current) return
          const rect = trigger.current.getBoundingClientRect()
          panel.style.left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px'
          panel.style.top = Math.max(8, rect.bottom + panel.offsetHeight + 8 < innerHeight ? rect.bottom + 4 : rect.top - panel.offsetHeight - 4) + 'px'
          panel.querySelector('button')?.focus({ preventScroll: true })
        }}
        onClick={event => { if ((event.target as Element).closest('button,a')) event.currentTarget.hidePopover() }}
        onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.hidePopover() }}>
        <button type="button" className={item} onClick={onEdit}><Edit size={16} />{t('common.edit')}</button>
        <button type="button" className={item} onClick={onDuplicate}><Copy size={16} />{t('finance.duplicate')}</button>
        {transactions && <Link className={item} href="/app/transactions"><ArrowRightLeft size={16} />{t('nav.transactions')}</Link>}
        <button type="button" className={cn(item, 'text-red-700')} onClick={onDelete}><Trash2 size={16} />{t('common.delete')}</button>
      </div>
    </>
  )
}

interface FinanceEmptyStateProps {
  filtered: boolean
  emptyTitle: string
  emptyDescription: string
  filteredTitle: string
  filteredDescription: string
  action?: { label: string; onClick: () => void }
}

export function FinanceEmptyState({ filtered, emptyTitle, emptyDescription, filteredTitle, filteredDescription, action }: FinanceEmptyStateProps) {
  return <EmptyState title={filtered ? filteredTitle : emptyTitle} description={filtered ? filteredDescription : emptyDescription} action={action} className="rounded-md border border-dashed border-slate-300 bg-slate-50/60 px-4" />
}

interface FinancePaginationProps {
  page: number
  totalPages: number
  totalItems: number
  label: string
  previousLabel: string
  nextLabel: string
  onPageChange: (page: number) => void
  pageSize?: number
  pageSizeLabel?: string
  onPageSizeChange?: (pageSize: number) => void
}

export function FinancePagination({ page, totalPages, totalItems, label, previousLabel, nextLabel, onPageChange, pageSize, pageSizeLabel, onPageSizeChange }: FinancePaginationProps) {
  if (totalItems === 0 || (totalPages <= 1 && pageSize === undefined)) return null

  const summary = label.replace('{page}', String(page)).replace('{pages}', String(totalPages)).replace('{total}', String(totalItems))
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-3" aria-label={summary}>
      <p aria-live="polite" className="text-sm tabular-nums text-slate-600">
        {pageSize && <strong className="mr-3 font-medium text-slate-900">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, totalItems)}</strong>}
        {summary}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {pageSize !== undefined && onPageSizeChange && <label className="flex items-center gap-2 text-sm text-slate-600">
          <span>{pageSizeLabel}</span>
          <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))} className="h-9 rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {FINANCE_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>}
        {totalPages > 1 && <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>{previousLabel}</Button>
          <Button type="button" size="sm" variant="outline" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>{nextLabel}</Button>
        </div>}
      </div>
    </nav>
  )
}
