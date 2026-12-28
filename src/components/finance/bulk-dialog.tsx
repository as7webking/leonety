'use client'

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/contexts/i18n-context'
import { createPortal } from 'react-dom'
import { isProtectedFinanceError } from '@/lib/finance-protection'
import { trapFocusWithin } from '@/lib/dialog-focus'

export function BulkDialog({ title, children, action, valid, onCancel, onApply, error }: {
  title: string
  children: ReactNode
  action: string
  valid: boolean
  onCancel: () => void
  onApply: () => Promise<void>
  error?: string
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement
    const root = document.documentElement
    const overflow = root.style.overflow
    root.style.overflow = 'hidden'
    dialog.showModal()
    return () => {
      dialog.close()
      root.style.overflow = overflow
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
      else document.querySelector<HTMLElement>('.finance-list-header input')?.focus({ preventScroll: true })
    }
  }, [])

  return createPortal(
    <dialog ref={ref} aria-labelledby={id} onKeyDown={event => trapFocusWithin(event.currentTarget, event)}
      onCancel={event => { event.preventDefault(); if (!pending.current) onCancel() }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-[640px] rounded-lg bg-white p-0 text-slate-950 shadow-xl backdrop:bg-slate-950/35">
      <form className="flex max-h-[92dvh] flex-col" aria-busy={busy} onSubmit={async event => {
        event.preventDefault()
        if (!valid || pending.current) return
        pending.current = true
        setBusy(true)
        setFailure('')
        try {
          await onApply()
        } catch (cause) {
          setFailure(isProtectedFinanceError(cause) ? t('finance.protectedRecord') : t('common.error'))
        } finally {
          pending.current = false
          setBusy(false)
        }
      }}>
        <h2 className="px-5 pt-4 text-lg font-semibold" id={id}>{title}</h2>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-4">
          <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">{children}</fieldset>
          {(failure || error) && <p role="alert" className="mt-2 text-sm text-red-700">{error || failure}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3 [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={!valid || busy}>{busy ? t('common.loading') : action}</Button>
        </div>
      </form>
    </dialog>, document.body
  )
}

export type BulkValues = Record<string, string | null>

export function BulkEditDialog({ count, onApply, onCancel }: {
  count: number
  onApply: (values: BulkValues) => Promise<void>
  onCancel: () => void
}) {
  const { t } = useI18n()
  // Absent keys stay unchanged. Only the explicit clear control can send null.
  const [fields, setFields] = useState<BulkValues>({})
  const set = (key: string, value: string | null) => setFields(current => ({ ...current, [key]: value }))
  const values = Object.entries(fields)
  const valid = values.length > 0 && values.every(([, value]) => value === null || value.trim())
  const labels = {
    category: t('transactions.bulkCategory'), date: t('transactions.bulkDate'),
    payment_method: t('transactions.bulkPaymentMethod'), note: t('transactions.bulkNote'),
  }
  const input = 'h-10 w-full min-w-0 rounded-md border bg-white px-2 disabled:bg-slate-100'
  return (
    <BulkDialog title={t('transactions.bulkEditTitle').replace('{count}', String(count))}
      action={t('transactions.bulkConfirm')} valid={valid} onCancel={onCancel}
      onApply={() => onApply(Object.fromEntries(values.map(([key, value]) => [key, value?.trim() ?? null])))}>
      <p className="text-slate-600">{t('transactions.bulkEditWarning').replace('{count}', String(count))}</p>
      {Object.entries(labels).map(([key, label]) => {
        const enabled = key in fields
        const clear = fields[key] === null
        return (
          <div key={key} className="grid items-center gap-2 sm:grid-cols-[11rem_1fr]">
            <label className="flex min-h-8 items-center gap-2 font-medium">
              <input type="checkbox" className="size-4 shrink-0" checked={enabled} onChange={event => {
                if (event.target.checked) set(key, '')
                else {
                  const next = { ...fields }
                  delete next[key]
                  setFields(next)
                }
              }} />
              {label}
            </label>
            <div className="min-w-0">
              {key === 'payment_method' ? (
                <select aria-label={label} disabled={!enabled || clear} className={input} value={fields[key] ?? ''}
                  onChange={event => set(key, event.target.value)}>
                  <option value="" disabled>...</option>
                  <option value="cash">{t('invoices.paymentCash')}</option>
                  <option value="bank_transfer">{t('invoices.paymentBankTransfer')}</option>
                  <option value="card">{t('invoices.paymentCard')}</option>
                </select>
              ) : (
                <input type={key === 'date' ? 'date' : 'text'} aria-label={label} className={input}
                  disabled={!enabled || clear} value={fields[key] ?? ''} onChange={event => set(key, event.target.value)} />
              )}
              {enabled && key !== 'date' && (
                <label className="mt-1 flex items-center gap-2 text-sm">
                  <input type="checkbox" aria-label={t('finance.clearValue') + ': ' + label} checked={clear}
                    onChange={event => set(key, event.target.checked ? null : '')} />
                  {t('finance.clearValue')}
                </label>
              )}
            </div>
          </div>
        )
      })}
    </BulkDialog>
  )
}
