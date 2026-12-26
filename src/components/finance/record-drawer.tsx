'use client'

import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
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
  return (
    <select aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)}
      className="h-10 w-full min-w-0 rounded-md border bg-white px-2">
      {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
    </select>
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
        <header className="flex items-center justify-between gap-3 border-b px-5 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <h2 id={id} className="text-lg font-semibold">{title}</h2>
          <Button type="button" variant="ghost" size="icon" aria-label={t('common.cancel')} disabled={busy} onClick={close}><X /></Button>
        </header>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} aria-busy={busy}>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
            <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3 sm:text-sm [&>*]:min-w-0 [&_input]:h-10 [&_input]:min-w-0 [&_input]:max-w-full [&_input]:bg-white [&_input]:focus-visible:outline-blue-600">
              {children}
            </fieldset>
          </div>
          <footer className="space-y-3 border-t bg-white px-5 py-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {(error || failed) && <p role="alert" className="max-h-20 overflow-auto break-words text-sm text-red-700">{error || t('common.error')}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close} disabled={busy}>{t('common.cancel')}</Button>
              <Button type="submit" className="h-auto min-h-10 whitespace-normal" disabled={busy}>{busy ? t('common.loading') : saveLabel}</Button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>
  )
}
