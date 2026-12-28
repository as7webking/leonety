import { useId, useRef, useState, type ReactNode } from 'react'
import { ArrowDownUp, ArrowRightLeft, Bookmark, Download, Printer, RotateCcw, Upload } from 'lucide-react'
import { AppSelect } from '@/components/app-select'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/contexts/i18n-context'
import { savedTableViewsI18n } from '@/lib/saved-table-views-i18n'
import { FinanceDateFilters, FinanceSearchInput, FinanceToolbar } from './finance-list'
import { TransactionMenu } from './transaction-controls'

type Field = 'date' | 'amount' | 'title' | 'created'
type Direction = 'asc' | 'desc'

interface Props {
  search: string
  onSearch: (value: string) => void
  category: string
  categories: { value: string; label: string }[]
  onCategory: (value: string) => void
  from: string
  to: string
  onDates: (from: string, to: string) => void
  field: Field
  direction: Direction
  onOrder: (field: Field, direction: Direction) => void
  grouped: boolean
  onGroup: (value: boolean) => void
  views?: ReactNode
  importing: boolean
  onImport: () => void
  onPrint: () => void
  onExport: () => void
  filtered: number
  selected: number
  currencyMode: 'workspace' | 'both'
  onCurrency: (value: 'workspace' | 'both') => void
  printForeign: boolean
  exportForeign: boolean
}

export function RecordToolbar(p: Props) {
  const { t, locale } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [printing, setPrinting] = useState(false)
  const order = p.field + '-' + p.direction
  const ordered = order !== 'date-desc' || p.grouped
  const action = printing ? t('common.print') : t('common.exportCsv')
  const open = (print: boolean) => {
    setPrinting(print)
    // Let the menu restore focus before opening the modal.
    requestAnimationFrame(() => dialog.current?.showModal())
  }
  return <>
    <FinanceToolbar filtersLabel={t('finance.filters')}
      filters={<>
        <div className="min-w-0 flex-[1_1_13rem] [&>label]:w-full">
          <FinanceSearchInput value={p.search} onChange={p.onSearch} label={t('finance.search')} placeholder={t('finance.search')} />
        </div>
        {(p.search || p.category || p.from || p.to || ordered) && (
          <Button variant="ghost" size="icon" aria-label={t('finance.reset')} title={t('finance.reset')}
            onClick={() => {
              p.onSearch(''); p.onCategory(''); p.onDates('', ''); p.onOrder('date', 'desc'); p.onGroup(false)
            }}><RotateCcw /></Button>
        )}
        <AppSelect value={p.category} onChange={p.onCategory} ariaLabel={t('common.category')}
          options={[{ value: '', label: t('transactions.allCategories') }, ...p.categories]}
          className="w-full sm:w-48 [&_.truncate]:whitespace-normal [&_.truncate]:break-words" />
        <FinanceDateFilters fromDate={p.from} toDate={p.to} change={p.onDates} />
      </>}
      sorting={<TransactionMenu label={t('finance.orderMenu')} icon={ArrowDownUp} active={ordered}>
        <span className="text-xs font-medium text-slate-600">{t('transactions.order')}</span>
        <AppSelect value={order} ariaLabel={t('transactions.order')} className="w-full"
          options={['date-desc', 'date-asc', 'amount-desc', 'amount-asc', 'title-asc', 'title-desc', 'created-desc', 'created-asc']
            .map(value => ({ value, label: t(`transactions.order.${value}`) }))}
          onChange={value => {
            const [field, direction] = value.split('-')
            p.onOrder(field as Field, direction as Direction)
          }} />
        <label className="flex min-h-10 items-center gap-2 px-2">
          <input type="checkbox" checked={p.grouped} onChange={event => p.onGroup(event.target.checked)} />
          {t('common.groupByMonth')}
        </label>
      </TransactionMenu>}
      utilities={<>
        {p.views && <TransactionMenu keepMounted icon={Bookmark} label={savedTableViewsI18n[locale].title}>
          <div className="[&_section]:m-0 [&_section]:border-0 [&_section]:p-0 [&_section>span]:hidden [&_select]:basis-full [&_form]:flex-col [&_input]:min-h-10 [&_details>div]:static [&_details>div]:shadow-none">
            {p.views}
          </div>
        </TransactionMenu>}
        <TransactionMenu label={t('finance.fileMenu')} icon={ArrowRightLeft}>
          <Button data-menu-action variant="ghost" className="justify-start" disabled={p.importing} onClick={p.onImport}>
            <Upload />{p.importing ? t('transactions.importing') : t('common.importCsv')}
          </Button>
          <Button data-menu-action variant="ghost" className="justify-start" disabled={!p.filtered} onClick={() => open(false)}>
            <Download />{t('common.exportCsv')}
          </Button>
          <Button data-menu-action variant="ghost" className="justify-start" disabled={!p.filtered} onClick={() => open(true)}>
            <Printer />{t('common.print')}
          </Button>
        </TransactionMenu>
      </>}
    />
    <dialog ref={dialog} aria-labelledby={title} className="no-print m-auto w-[min(26rem,92vw)] rounded-lg bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <h2 id={title} className="text-lg font-semibold">{action}</h2>
      <p className="my-3 text-sm text-slate-600">{printing && p.selected
        ? t('finance.selectedCount').replace('{count}', String(p.selected))
        : (printing ? t('finance.printScope') : t('finance.exportScope')) + ' (' + p.filtered + ')'}</p>
      {(printing ? p.printForeign : p.exportForeign) && <label className="grid gap-1 text-sm">{t('common.currency')}
        <select className="min-h-10 w-full rounded-md border border-slate-200 px-2" value={p.currencyMode}
          onChange={event => p.onCurrency(event.target.value as Props['currencyMode'])}>
          <option value="workspace">{t('currencySnapshot.workspaceOnly')}</option>
          <option value="both">{t('currencySnapshot.originalAndWorkspace')}</option>
        </select>
      </label>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => dialog.current?.close()}>{t('common.cancel')}</Button>
        <Button disabled={!p.filtered} onClick={() => {
          dialog.current?.close()
          if (printing) p.onPrint()
          else p.onExport()
        }}>{printing ? <Printer /> : <Download />}{action}</Button>
      </div>
    </dialog>
  </>
}
