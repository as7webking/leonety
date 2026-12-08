'use client'

import { Printer } from 'lucide-react'
import { useI18n } from '@/contexts/i18n-context'
import { formatCashBookAmount } from '@/lib/cash-book-money'
import { getCashDenominations, type CashDenominationSnapshot } from '@/lib/cash-book-denominations'
import styles from './cash-book-reconciliation-print-document.module.css'

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00.000Z`))
}

export interface CashBookReconciliationPrintModel {
  workspaceName: string
  registerName: string
  currency: string
  countDate: string
  countedAt: string
  expectedBalanceMinor: string
  countedBalanceMinor: string
  discrepancyMinor: string
  notes: string | null
  discrepancyReason: string | null
  responsibleUser: string
  denominationSnapshot: CashDenominationSnapshot | null
  adjustment: { date: string; amountMinor: string; kind: 'income' | 'expense'; ledgerEntryId: string; reason: string } | null
}

export function CashBookReconciliationPrintDocument({ model }: { model: CashBookReconciliationPrintModel }) {
  const { locale, t } = useI18n()
  const money = (minor: string) => formatCashBookAmount(minor, model.currency, locale)
  const countDate = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(`${model.countDate}T00:00:00.000Z`))
  const countedAt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
    .format(new Date(model.countedAt))

  return (
    <section className={`print-area print-kassenbuch ${styles.document}`} aria-label={t('cashBook.countTitle')}>
      <div className={styles.toolbar}>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2">
          <Printer className="h-4 w-4" aria-hidden="true" />{t('cashBook.printCount')}
        </button>
      </div>
      <div className={styles.header}>
        <div>
          <h1>{t('cashBook.countTitle')}</h1>
          <p className={styles.workspace}>{model.workspaceName}</p>
          <p>{t('cashBook.register')}: {model.registerName} · {model.currency}</p>
        </div>
        <dl className={styles.meta}>
          <div><dt>{t('cashBook.countDate')}</dt><dd>{countDate}</dd></div>
          <div><dt>{t('cashBook.countTimestamp')}</dt><dd>{countedAt}</dd></div>
        </dl>
      </div>
      <dl className={styles.balances}>
        <div><dt>{t('cashBook.expectedAmount')}</dt><dd>{money(model.expectedBalanceMinor)}</dd></div>
        <div><dt>{t('cashBook.countedAmount')}</dt><dd>{money(model.countedBalanceMinor)}</dd></div>
        <div><dt>{t('cashBook.discrepancy')}</dt><dd>{money(model.discrepancyMinor)}</dd></div>
        <div><dt>{t('cashBook.responsibleUser')}</dt><dd>{model.responsibleUser}</dd></div>
      </dl>
      {model.denominationSnapshot && <section className={styles.note}>
        <h2>{t('cashBook.denominationSnapshot')}</h2>
        {(['banknote', 'coin'] as const).map((kind) => {
          const configured = getCashDenominations(model.currency)?.filter((item) => item.kind === kind) ?? []
          const lines = model.denominationSnapshot?.denominations.filter((line) => configured.some((item) => item.minor === line.denominationMinor)) ?? []
          if (!lines.length) return null
          return <div key={kind}>
            <h3>{t(kind === 'banknote' ? 'cashBook.banknotes' : 'cashBook.coins')}</h3>
            <ul>{lines.map((line) => <li key={line.denominationMinor}>
              {money(line.denominationMinor)} × {line.quantity} = {money(line.subtotalMinor)}
            </li>)}</ul>
          </div>
        })}
      </section>}
      {model.adjustment && <section className={styles.note}>
        <h2>{t('cashBook.adjustmentPosted')}</h2>
        <p>{t(model.adjustment.kind === 'income' ? 'cashBook.incomeKind' : 'cashBook.expenseKind')}: {money(model.adjustment.amountMinor)} · {formatDate(model.adjustment.date, locale)}</p>
        <p>{t('cashBook.linkedEntry')}: {model.adjustment.ledgerEntryId}</p>
        <p>{t('cashBook.adjustmentReason')}: {model.adjustment.reason}</p>
      </section>}
      {model.discrepancyReason && <section className={styles.note}><h2>{t('cashBook.discrepancyReason')}</h2><p>{model.discrepancyReason}</p></section>}
      {model.notes && <section className={styles.note}><h2>{t('cashBook.countNotes')}</h2><p>{model.notes}</p></section>}
      <p className={styles.disclaimer}>{t('cashBook.countNoAdjustment')}</p>
    </section>
  )
}
