'use client'

import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import { useI18n } from '@/contexts/i18n-context'
import { trapFocusWithin } from '@/lib/dialog-focus'

export function RecordSelect({ value, options, onChange, ariaLabel }: {
  value: string
  options: { value: string; label: string; disabled?: boolean }[]
  onChange: (value: string) => void
  ariaLabel: string
}) {
  const selected = options.find(option => option.value === value)
  return (
    <span className="relative flex min-h-10 items-center justify-between gap-1 rounded-md border bg-white px-3 focus-within:ring-2 focus-within:ring-blue-600">
      <span aria-hidden className="min-w-0 [overflow-wrap:anywhere]">{selected?.label ?? value}</span>
      <ChevronDown aria-hidden className="size-4 shrink-0 text-slate-500" />
      <select aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
        {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
      </select>
    </span>
  )
}

export function RecordDrawer({ title, children, error, saveLabel, onClose, onSubmit, version }: {
  title: string
  children: ReactNode
  error: string
  saveLabel: string
  onClose: () => void
  onSubmit: (event: FormEvent) => Promise<void>
  version: string
}) {
  const { t } = useI18n()
  const id = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const [initial] = useState(version)
  const dirty = initial !== version
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useBodyScrollLock(true)

  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement
    const viewport = window.visualViewport
    const fit = () => {
      if (!viewport) return
      dialog.style.height = viewport.height + 'px'
      dialog.style.top = viewport.offsetTop + 'px'
    }
    fit()
    dialog.showModal()
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function close() {
    if (!pending.current && (!dirty || window.confirm(t('finance.closeUnsaved')))) onClose()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFailed(false)
    try {
      await onSubmit(event)
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={event => { event.preventDefault(); close() }}
      onKeyDown={event => trapFocusWithin(event.currentTarget, event)}
      className="fixed inset-auto right-0 top-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-white text-slate-950 shadow-xl backdrop:bg-slate-950/30 sm:w-[500px]">
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <h2 id={id} className="min-w-0 text-lg font-semibold [overflow-wrap:anywhere]">{title}</h2>
          <Button type="button" variant="ghost" size="icon" aria-label={t('common.cancel')} disabled={busy} onClick={close}><X /></Button>
        </header>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} aria-busy={busy}>
          <div className="min-h-0 flex-1 scroll-py-3 overflow-y-auto overscroll-contain px-4 py-3">
            <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2.5 [overflow-wrap:anywhere] max-[359px]:grid-cols-1 sm:text-sm [&>*]:min-w-0 [&_label]:min-w-0 [&_label>span.text-sm]:block [&_input]:h-10 [&_input]:min-w-0 [&_input]:max-w-full [&_input]:bg-white [&_input]:focus-visible:outline-blue-600 [&_textarea]:focus-visible:outline-blue-600">
              {children}
            </fieldset>
          </div>
          <footer className="shrink-0 space-y-2 border-t bg-white px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
            {(error || failed) && <p role="alert" className="max-h-20 overflow-auto break-words text-sm text-red-700">{error || t('common.error')}</p>}
            <div className="flex justify-end gap-2 [&_button]:h-auto [&_button]:min-h-10 [&_button]:min-w-0 [&_button]:whitespace-normal [&_button]:[overflow-wrap:anywhere] max-sm:[&_button]:flex-1 max-sm:[&_button]:px-2">
              <Button type="button" variant="outline" onClick={close} disabled={busy}>{t('common.cancel')}</Button>
              <Button type="submit" className="h-auto min-h-10 whitespace-normal" disabled={busy}>{busy ? t('common.loading') : saveLabel}</Button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>
  )
}
