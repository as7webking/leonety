import { useId, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { useI18n } from '@/contexts/i18n-context'
import { Clock3, ArrowRightLeft, Copy, Edit, Ellipsis, Trash2, Search } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { formatBusinessDate, localDateInputValue, FINANCE_PAGE_SIZES, getFinanceDatePreset, getFinanceDatePresetRange, isValidOptionalDateRange, type FinanceDatePreset } from '@/lib/finance-ui'
import { TransactionDates } from './transaction-controls'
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

export function FinanceDate({ record, locale }: {
  record: { date: string; transaction_time?: string | null; created_at: string | null; updated_at?: string | null }
  locale: string
}) {
  const { t } = useI18n()
  const id = useId()
  const details = useRef<HTMLDivElement>(null)
  const created = record.created_at && Number.isFinite(Date.parse(record.created_at)) ? new Date(record.created_at) : null
  const createdLabel = created && (localDateInputValue(created) === record.date
    ? created.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : created.toLocaleDateString(locale))
  const businessDate = formatBusinessDate(record.date, locale)
  return (
    <div className="text-sm leading-5">
      <time dateTime={record.date}>{businessDate}</time>
      <div className="flex flex-wrap items-center gap-x-1 text-xs">
        {record.transaction_time && <span title={t('finance.transactionTime')}>{record.transaction_time}</span>}
        {(created || record.updated_at) && (
          <>
            <button type="button" aria-controls={id} onClick={() => details.current?.togglePopover()} title={t('workspaces.createdAt')} aria-label={t('workspaces.createdAt') + ': ' + (created?.toLocaleString(locale) ?? t('finance.modifiedAt'))}
              className="flex items-center gap-1 align-middle text-xs text-slate-500 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600">
              <Clock3 size={13} aria-hidden />
              {!record.transaction_time && createdLabel}
            </button>
            <div ref={details} id={id} popover="auto" className="m-auto w-[min(21rem,92vw)] space-y-2 rounded-md border bg-white p-4 text-left shadow-md">
              <p>{t('common.date')}: {businessDate}</p>
              {record.transaction_time && <p>{t('finance.transactionTime')}: {record.transaction_time}</p>}
              <FinanceAuditTimes record={record} locale={locale} />
            </div>
          </>
        )}
      </div>
    </div>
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

export function FinanceToolbar({ filtersLabel, filters, sorting, utilities }: {
  filtersLabel: string
  filters: ReactNode
  sorting: ReactNode
  utilities: ReactNode
}) {
  return (
    <section aria-label={filtersLabel} className="relative mb-3 flex min-w-0 flex-wrap items-center gap-2 [&_button[aria-haspopup=listbox]]:min-h-10 [&_button[aria-haspopup=listbox]]:shadow-none [&>select]:max-sm:w-full [&>div[role=group]]:max-sm:w-full">
      {filters}
      <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full sm:ml-auto">
        {sorting}
        {utilities}
      </div>
    </section>
  )
}

export function FinanceDateFilters({ fromDate, toDate, change }: {
  fromDate: string
  toDate: string
  change: (from: string, to: string) => void
}) {
  const { t } = useI18n()
  const labels = {
    thisMonth: t('dashboard.periodThisMonth'), lastMonth: t('dashboard.periodLastMonth'),
    thisYear: t('dashboard.periodThisYear'), all: t('dashboard.periodAllTime'), custom: t('dashboard.periodCustom'),
  }
  return (
    <>
      <select aria-label={t('dashboard.periodPreset')} value={getFinanceDatePreset(fromDate, toDate)}
        className="h-10 min-w-0 max-w-full rounded-md border border-slate-200 bg-white px-2 text-sm focus-visible:ring-2 focus-visible:ring-blue-600"
        onChange={event => {
          if (event.target.value === 'custom') return
          const range = getFinanceDatePresetRange(event.target.value as Exclude<FinanceDatePreset, 'custom'>)
          change(range.fromDate, range.toDate)
        }}>
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <TransactionDates from={fromDate} to={toDate} change={change} />
      {!isValidOptionalDateRange(fromDate, toDate) && <p role="alert" className="text-sm text-red-700">{t('finance.invalidDateRange')}</p>}
    </>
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
    <div className={cn('overflow-clip rounded-md border border-slate-200 bg-white xl:[&_:focus]:scroll-mt-[calc(var(--finance-offset,0px)+4rem)]', selectionLabel ? 'finance-list-grid-with-selection' : 'finance-list-grid-no-selection')}>
      <div className={cn('finance-list-header [overflow-wrap:anywhere] flex items-center justify-end border-b bg-slate-50 px-3 text-xs font-semibold text-slate-600 lg:grid lg:min-h-11 lg:px-4 xl:sticky xl:top-[var(--finance-offset,0px)] xl:z-10 print:static', selectionLabel ? 'finance-list-grid-with-selection' : 'finance-list-grid-no-selection', !selectPage && 'hidden')}>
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
  badge?: ReactNode
  selection?: ReactNode
  actions?: ReactNode
  className?: string
}

export function FinanceListRow({ title, description, category, date, amount, badge, selection, actions, className }: FinanceListRowProps) {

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
        {amount}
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
    <nav className="mt-3 flex flex-wrap items-center justify-between gap-2 [&_button]:h-auto [&_button]:min-h-9 [&_button]:whitespace-normal" aria-label={summary}>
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
        {totalPages > 1 && <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>{previousLabel}</Button>
          <Button type="button" size="sm" variant="outline" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>{nextLabel}</Button>
        </div>}
      </div>
    </nav>
  )
}
