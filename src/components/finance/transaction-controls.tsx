import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CalendarDays, ChevronDown, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/contexts/i18n-context'
import { cn } from '@/lib/utils'

export function TransactionMenu({ label, icon: Icon, active, keepMounted, children }: {
  label: string
  icon: LucideIcon
  active?: boolean
  keepMounted?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    function dismiss(event: Event) {
      const target = event.target
      if (target instanceof Element && !root.current?.contains(target) && !target.closest('[role=listbox]')) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  return (
    <div ref={root} className="min-w-0 sm:relative" onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        setOpen(false)
        trigger.current?.focus()
      }
    }}>
      <Button type="button" ref={trigger} variant="outline" aria-expanded={open} aria-controls={id}
        className={cn('h-auto min-h-10 max-w-full whitespace-normal px-3 py-2', (open || active) && 'border-blue-300 bg-blue-50 text-blue-700')}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          setOpen(!open)
        }}>
        <Icon />{label}<ChevronDown />
      </Button>
      {(open || keepMounted) && <div id={id} role="group" aria-label={label} hidden={!open}
        onClick={event => {
          if ((event.target as Element).closest('[data-menu-action]')) {
            setOpen(false)
            trigger.current?.focus()
          }
        }}
        className="absolute inset-x-0 z-30 mt-1 grid gap-2 rounded-md border border-slate-200 bg-white p-2 text-sm shadow-lg sm:left-auto sm:right-0 sm:w-72 [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal [&_button]:text-left [&_.truncate]:whitespace-normal [&_.truncate]:break-words">
        {children}
      </div>}
    </div>
  )
}

export function TransactionDates({ from, to, change, report = false }: {
  from: string
  to: string
  change: (from: string, to: string) => void
  report?: boolean
}) {
  const { t, locale } = useI18n()
  const invalid = !!from && !!to && from > to
  return (
    <div className={cn('grid min-w-0 flex-auto grid-cols-2 gap-2 text-sm', !report && 'basis-[24rem] lg:max-w-[26rem]')}>
      {[from, to].map((value, i) => (
        <label key={i} className={cn('grid min-w-0 items-center gap-x-1 rounded-md border bg-white px-2 py-1 text-slate-600 focus-within:ring-2 focus-within:ring-blue-600',
          !report && 'sm:grid-cols-[auto_minmax(0,1fr)]',
          invalid ? 'border-red-500' : value && !report ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-slate-200')}>
          <span className="text-xs font-medium">{report ? (i ? t('transactions.printTo') : t('transactions.printFrom')) : (i ? t('common.to') : t('common.from'))}</span>
          <span className="relative min-w-0 [&:focus-within>span]:hidden">
            {!value && <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-between text-slate-400">
              &ndash;<CalendarDays className="size-4" />
            </span>}
            <input type="date" lang={locale} aria-invalid={invalid} value={value}
              className={cn('h-[30px] w-full min-w-0 max-w-full bg-transparent tabular-nums text-slate-900 outline-none', !value && 'opacity-0 focus:opacity-100')}
              onChange={event => i ? change(from, event.target.value) : change(event.target.value, to)} />
          </span>
        </label>
      ))}
    </div>
  )
}
