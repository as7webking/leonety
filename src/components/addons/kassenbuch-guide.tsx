'use client'

import { useI18n } from '@/contexts/i18n-context'

const steps = [
  ['kassenbuch.docs.workflowTitle', 'kassenbuch.docs.workflowBody'],
  ['cashBook.history', 'kassenbuch.docs.entries'],
  ['cashBook.correct', 'kassenbuch.docs.corrections'],
  ['cashBook.transferTitle', 'kassenbuch.docs.transfers'],
  ['cashBook.reconciliationStatus', 'kassenbuch.docs.close'],
  ['cashBook.exportCenterTitle', 'kassenbuch.docs.export'],
  ['addons.details.deactivation', 'kassenbuch.docs.resume'],
]

export function KassenbuchGuide() {
  const { t } = useI18n()
  return (
    <ol className="list-decimal space-y-3 pl-5 text-sm leading-6 text-slate-700 marker:font-semibold">
      {steps.map(([title, body]) => (
        <li key={body}>
          <strong className="font-semibold text-slate-950">{t(title)}</strong>
          <p>{t(body)}</p>
        </li>
      ))}
    </ol>
  )
}
