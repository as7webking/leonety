import { useId, useState, type ReactNode } from 'react'
import { Ellipsis, SlidersHorizontal } from 'lucide-react'
import { useI18n } from '@/contexts/i18n-context'
import { Button } from '@/components/ui/button'

export const crmHeader = 'pb-3 lg:sticky lg:top-0 lg:z-10 bg-background py-2 [&_p]:text-sm [&>div]:gap-2 [&_button]:whitespace-normal'
export const crmBadge = 'inline-flex w-fit rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700'
export const crmRow = 'grid min-w-0 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1fr)_minmax(7rem,18%)_auto]'

export function CrmFilters({ children, label }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { t } = useI18n()
  return <>
    <Button type="button" className="lg:hidden" variant="outline" aria-expanded={open}
      aria-controls={id} onClick={() => setOpen(!open)}>
      <SlidersHorizontal />{label ?? t('common.filters')}
    </Button>
    <div id={id} className={`${open ? 'grid' : 'hidden'} min-w-0 gap-2 lg:grid`}>{children}</div>
  </>
}

export function CrmActions({ name, children }: { name: string; children: ReactNode }) {
  const id = useId()
  const { t } = useI18n()
  const label = t('clients.crm.actions')
  return <>
    <Button type="button" variant="outline" size="icon" title={label} aria-label={label + ': ' + name}
      popoverTarget={id}><Ellipsis /></Button>
    <div id={id} popover="auto" role="group" aria-label={label}
      className="fixed inset-auto m-0 max-h-[75dvh] w-60 max-w-[95vw] overflow-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg [&_button]:h-auto [&_button]:min-h-10 [&_button]:w-full [&_button]:justify-start [&_button]:whitespace-normal [&_button]:text-left"
      onToggle={event => {
        const panel = event.currentTarget
        if (!panel.matches(':popover-open')) return
        const rect = panel.previousElementSibling!.getBoundingClientRect()
        panel.style.left = Math.max(6, rect.right - panel.offsetWidth) + 'px'
        panel.style.top = Math.max(6, Math.min(rect.bottom + 4, innerHeight - panel.offsetHeight - 6)) + 'px'
        panel.querySelector<HTMLElement>('button:enabled,a')?.focus()
      }}
      onClick={event => {
        if ((event.target as Element).closest('button,a')) event.currentTarget.hidePopover()
      }}>
      <div className="grid gap-1">{children}</div>
    </div>
  </>
}
