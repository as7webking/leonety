'use client'

import { Printer } from 'lucide-react'
import { useI18n } from '@/contexts/i18n-context'
import { formatCashBookAmount } from '@/lib/cash-book-money'
import type { PeriodClosurePrintModel } from '@/lib/cash-book-print'
import styles from './cash-book-reconciliation-print-document.module.css'

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00.000Z`))
}

export function CashBookPeriodClosurePrintDocument({ model }: { model: PeriodClosurePrintModel }) {
  const { locale, t } = useI18n()
  const money = (minor: string) => formatCashBookAmount(minor, model.currency, locale)
  const range = model.periodStart === model.periodEnd
    ? formatDate(model.periodStart, locale)
    : `${formatDate(model.periodStart, locale)} – ${formatDate(model.periodEnd, locale)}`
  return <section className={`print-area print-kassenbuch ${styles.document}`} aria-label={t('cashBook.closingReport')}>
    <div className={styles.toolbar}><button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2"><Printer className="h-4 w-4" aria-hidden="true" />{t('cashBook.closingPrint')}</button></div>
    <div className={styles.header}><div><h1>{t('cashBook.closingReport')}</h1><p className={styles.workspace}>{model.workspaceName}</p><p>{t('cashBook.register')}: {model.registerName} · {model.currency}</p></div><dl className={styles.meta}><div><dt>{t('kassenbuch.period')}</dt><dd>{range}</dd></div><div><dt>{t('cashBook.closedAt')}</dt><dd>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(model.closedAt))}</dd></div></dl></div>
    <dl className={styles.balances}>
      <div><dt>{t('cashBook.periodOpening')}</dt><dd>{money(model.openingBalanceMinor)}</dd></div>
      <div><dt>{t('cashBook.periodIncome')}</dt><dd>{money(model.incomeTotalMinor)}</dd></div>
      <div><dt>{t('cashBook.periodExpenses')}</dt><dd>{money(model.expenseTotalMinor)}</dd></div>
      <div><dt>{t('cashBook.periodTransferIn')}</dt><dd>{money(model.transferInTotalMinor)}</dd></div>
      <div><dt>{t('cashBook.periodTransferOut')}</dt><dd>{money(model.transferOutTotalMinor)}</dd></div>
      <div><dt>{t('cashBook.periodClosing')}</dt><dd>{money(model.closingBalanceMinor)}</dd></div>
      <div><dt>{t('cashBook.reconciliationStatus')}</dt><dd>{t(model.reconciliationStatus === 'matched' ? 'cashBook.reconciliationMatched' : model.reconciliationStatus === 'discrepancy' ? 'cashBook.reconciliationDifference' : 'cashBook.notReconciled')}</dd></div>
      <div><dt>{t('cashBook.responsibleUser')}</dt><dd>{model.closedBy}</dd></div>
    </dl>
  </section>
}
