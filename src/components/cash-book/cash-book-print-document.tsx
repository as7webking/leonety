'use client'

import { Printer } from 'lucide-react'
import { useI18n } from '@/contexts/i18n-context'
import type { CashBookPrintModel } from '@/lib/cash-book-print'
import { formatCashBookAmount } from '@/lib/cash-book-money'
import styles from './cash-book-print-document.module.css'

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00.000Z`))
}

export function CashBookPrintDocument({ model, density = 'standard' }: { model: CashBookPrintModel; density?: 'standard' | 'compact' }) {
  const { locale, t } = useI18n()
  const money = (minor: number | string) => formatCashBookAmount(minor, model.currency, locale)

  return (
    <section className={`print-area print-kassenbuch ${styles.document}`} data-density={density} aria-label={t('cashBook.moduleTitle')}>
      <div className={styles.toolbar}>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2">
          <Printer className="h-4 w-4" aria-hidden="true" />{t('cashBook.print')}
        </button>
      </div>

      <div className={styles.header}>
        <div>
          <h1>{t('cashBook.moduleTitle')}</h1>
          <p className={styles.workspace}>{model.workspaceName}</p>
          <p>{t('cashBook.register')}: {model.registerName}</p>
        </div>
        <dl className={styles.meta}>
          <div><dt>{t('kassenbuch.period')}</dt><dd>{formatDate(model.periodStart, locale)} – {formatDate(model.periodEnd, locale)}</dd></div>
          <div><dt>{t('kassenbuch.currency')}</dt><dd>{model.currency}</dd></div>
        </dl>
      </div>

      <dl className={styles.balances}>
        <div><dt>{t('cashBook.opening')}</dt><dd>{money(model.openingBalanceMinor)}</dd></div>
        <div><dt>{t('cashBook.periodIncome')}</dt><dd>{money(model.incomeTotalMinor)}</dd></div>
        <div><dt>{t('cashBook.periodExpenses')}</dt><dd>{money(model.expenseTotalMinor)}</dd></div>
        <div><dt>{t('cashBook.periodTransferIn')}</dt><dd>{money(model.transferInTotalMinor)}</dd></div>
        <div><dt>{t('cashBook.periodTransferOut')}</dt><dd>{money(model.transferOutTotalMinor)}</dd></div>
        <div><dt>{t('cashBook.closing')}</dt><dd>{money(model.closingBalanceMinor)}</dd></div>
      </dl>

      <table className={styles.table}>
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
          {model.rows.length ? model.rows.map((row) => (
            <tr key={row.id}>
              <td>{row.incomeMinor === null ? '' : money(row.incomeMinor)}</td>
              <td>{row.expenseMinor === null ? '' : money(row.expenseMinor)}</td>
              <td>{formatDate(row.date, locale)}</td>
              <td>{money(row.balanceMinor)}</td>
              <td>
                {row.text}
                {row.receiptNumber && <span className={styles.receipt}>{t('cashBook.receiptNumber')}: {row.receiptNumber}</span>}
                {row.receiptReference && <span className={styles.receipt}>{t('cashBook.receipt')}: {row.receiptReference}</span>}
                {row.correctionReference && <span className={styles.receipt}>{t('cashBook.correctionReference')}: {row.correctionReference}</span>}
                {row.correctionReason && <span className={styles.receipt}>{t('cashBook.correctionReason')}: {row.correctionReason}</span>}
                <span className={styles.receipt}>{t('cashBook.internalPostingReference')}: {row.id}</span>
                {row.receiptDocuments.map((receipt) => <span className={styles.receipt} key={`${receipt.filename}:${receipt.receiptDate ?? ''}`}>
                  {receipt.receiptDate && `${t('cashBook.receiptDate')}: ${formatDate(receipt.receiptDate, locale)} · `}
                  {receipt.externalReceiptNumber && `${t('cashBook.externalReceiptNumber')}: ${receipt.externalReceiptNumber} · `}
                  {receipt.description ?? receipt.filename}
                  {receipt.supersedesReceiptId && ` · ${t('cashBook.replacesReceipt')}: ${receipt.supersedesReceiptId}`}
                  {receipt.changeReason && ` · ${receipt.changeReason}`}
                </span>)}
              </td>
            </tr>
          )) : <tr><td colSpan={5}>{t('cashBook.noEntries')}</td></tr>}
        </tbody>
      </table>
      <div className={styles.pageNumber} data-label={t('cashBook.pageNumber')} aria-hidden="true" />
    </section>
  )
}
