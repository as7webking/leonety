import { useEffect, useId, useRef, useState } from 'react'
import { Info, TriangleAlert } from 'lucide-react'
import { useI18n } from '@/contexts/i18n-context'
import { useCurrencyFormat } from '@/contexts/currency-format-context'
import { normalizeCurrencyCode } from '@/lib/currency'
import { fetchIndicativeRate, rateRefreshMs } from '@/lib/exchange-rates-client'
import { getMoneyConversionPreview, mapWithConcurrency } from '@/lib/transaction-fx'
import { formatHistoricalRateDetail } from '@/lib/finance-ui'

type Latest = Awaited<ReturnType<typeof fetchIndicativeRate>>
interface FxRecord {
  currency: string
  amount: number | string
  workspace_currency?: string | null
  workspace_amount?: string | number | null
  exchange_rate?: string | number | null
  exchange_rate_source?: string | null
  exchange_rate_date?: string | null
  exchange_rate_at?: string | null
}

export function useFinanceQuotes(rows: FxRecord[], workspaceCurrency?: string | null) {
  const to = normalizeCurrencyCode(workspaceCurrency)
  const currencies = [...new Set(rows.map(row => normalizeCurrencyCode(row.currency)))]
    .filter(from => from !== to).sort().join(',')
  const [quotes, setQuotes] = useState<Record<string, Latest>>({})
  useEffect(() => {
    if (!currencies || !workspaceCurrency) return
    let disposed = false
    let next = 0
    let timer: number
    const refresh = async () => {
      if (document.hidden || Date.now() < next) return
      next = Infinity
      const entries = await mapWithConcurrency(currencies.split(','), 3, async from =>
        [from + ':' + to, disposed ? null : await fetchIndicativeRate(from, to)] as const)
      if (disposed) return
      setQuotes(Object.fromEntries(entries))
      next = Date.now() + rateRefreshMs
      timer = window.setTimeout(refresh, rateRefreshMs)
    }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [currencies, to, workspaceCurrency])
  return { to, quotes }
}

export function FinanceFx({ record, market, locale }: {
  record: FxRecord
  market: ReturnType<typeof useFinanceQuotes>
  locale: string
}) {
  const { t } = useI18n()
  const { format } = useCurrencyFormat()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const from = normalizeCurrencyCode(record.currency)
  const saved = normalizeCurrencyCode(record.workspace_currency ?? market.to)
  const original = format(Number(record.amount), from, locale)
  const amount = (
    <div className="min-w-0 max-w-full overflow-x-auto whitespace-nowrap font-semibold leading-5 tabular-nums text-slate-950">
      {original}
    </div>
  )
  if (from === market.to && from === saved) return amount
  const historical = from !== saved && record.workspace_amount != null && Number.isFinite(Number(record.workspace_amount))
    ? format(Number(record.workspace_amount), saved, locale) : null
  const latest = market.quotes[from + ':' + market.to]
  const quote = latest?.quote
  const preview = quote && getMoneyConversionPreview(String(record.amount), quote.rate, market.to)
  const indicative = preview != null ? '≈ ' + format(Number(preview), market.to, locale) : null
  const retrieved = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? <p>{t('finance.retrieved')}: <time dateTime={value}>{new Date(value).toLocaleString(locale, { timeZoneName: 'shortOffset' })}</time></p>
    : null
  const rate = (value: FxRecord['exchange_rate'], source: FxRecord['exchange_rate_source'], date: FxRecord['exchange_rate_date'], to: string) =>
    formatHistoricalRateDetail({ rate: value, source, rateDate: date, fromCurrency: from, toCurrency: to, locale, label: t('currencySnapshot.rate') })
  const status = historical ? t('finance.booked') : indicative
    ? t(latest?.stale ? 'finance.stale' : 'finance.indicative') : t('currencySnapshot.noSnapshotShort')
  const label = t('finance.fxDetails') + ': ' + original
  const missing = historical === null && from !== saved
  const hint = missing ? label + ' · ' + t('currencySnapshot.noSnapshot') : label
  return (
    <>
      {amount}
      <button ref={trigger} type="button" popoverTarget={id} aria-controls={id} title={hint}
        aria-label={hint + ' · ' + status + ' ' + (historical ?? indicative ?? '')}
        className="flex min-h-8 max-w-full items-center justify-end gap-1 text-right text-xs leading-4 text-slate-600 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 lg:min-h-6">
        <span className="min-w-0 [overflow-wrap:anywhere]">{status} {historical ?? indicative}</span>
        {missing
          ? <TriangleAlert size={15} className="shrink-0 text-amber-800" aria-hidden="true" />
          : <Info size={15} className="shrink-0 text-blue-700" aria-hidden="true" />}
      </button>
      <div id={id} popover="auto" role="group" aria-label={label}
        className="fixed inset-auto m-0 max-h-[85dvh] w-80 max-w-[94vw] space-y-3 overflow-auto rounded-md border border-slate-200 bg-white p-4 text-left text-xs leading-5 text-slate-600 shadow-lg [overflow-wrap:anywhere]"
        onToggle={event => {
          const panel = event.currentTarget
          if (!panel.matches(':popover-open') || !trigger.current) return
          const rect = trigger.current.getBoundingClientRect()
          panel.style.left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px'
          panel.style.top = Math.max(8, rect.bottom + panel.offsetHeight + 8 < innerHeight ? rect.bottom + 4 : rect.top - panel.offsetHeight - 4) + 'px'
        }}>
        <strong className="block text-sm text-slate-950">{t('currencySnapshot.originalAmount')}: {original}</strong>
        {from !== saved && <div>
          <strong className="text-slate-900">{t('finance.booked')} {historical}</strong>
          {historical ? <>
            <p>{rate(record.exchange_rate, record.exchange_rate_source, record.exchange_rate_date, saved)}</p>
            {retrieved(record.exchange_rate_at)}
          </> : <p role="note">{t('currencySnapshot.noSnapshot')}</p>}
        </div>}
        {from !== market.to && <div className="border-t pt-2">
          <strong className="text-slate-900">{t('finance.indicative')} {indicative}</strong>
          {quote ? <>
            {latest.stale && <p className="font-semibold">{t('finance.stale')}</p>}
            <p>{rate(quote.rate, quote.provider, quote.rateDate, market.to)}</p>
            {retrieved(quote.fetchedAt)}
            <p>{t('finance.excluded')}</p>
          </> : <p>{t(latest === undefined ? 'currencySnapshot.rateLoading' : 'currencySnapshot.noSnapshotShort')}</p>}
        </div>}
      </div>
    </>
  )
}
