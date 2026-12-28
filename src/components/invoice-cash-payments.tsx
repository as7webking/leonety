'use client'

import Link from 'next/link'
import { addonFoundationDictionaries } from '@/lib/addon-foundation-i18n'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useWorkspaceAddons } from '@/contexts/workspace-addon-context'
import type { Locale } from '@/lib/i18n-shared'

const labels = {
  en: ['Select register', 'Post cash receipt', 'Confirm physical cash received and not already recorded in this register.', 'Check the register, payment and posting period, then reload.', 'No active register in this currency'],
  de: ['Kasse wählen', 'Bareingang buchen', 'Bestätigen Sie, dass Sie Bargeld erhalten und noch nicht verbucht haben.', 'Kasse, Zahlung und Zeitraum prüfen und neu laden.', 'Keine aktive Kasse in dieser Währung'],
  ru: ['Выберите кассу', 'Внести наличные', 'Подтвердите получение наличных. Убедитесь, что они ещё не внесены в кассу.', 'Проверьте кассу, платёж и период, затем обновите страницу.', 'Нет активной кассы в этой валюте'],
  uk: ['Оберіть касу', 'Внести готівку', 'Підтвердьте отримання готівки, яку ще не внесено до каси.', 'Перевірте касу, платіж і період та оновіть сторінку.', 'Немає активної каси в цій валюті'],
  fr: ['Choisir la caisse', 'Enregistrer les espèces', 'Confirmez la réception des espèces non encore enregistrées.', 'Vérifiez la caisse, le paiement et la période puis rechargez.', 'Aucune caisse active dans cette devise'],
  tr: ['Kasa seçin', 'Nakit girişi kaydet', 'Henüz kaydedilmemiş nakit ödemeyi aldığınızı onaylayın.', 'Kasayı, ödemeyi ve dönemi kontrol edip yenileyin.', 'Bu para biriminde aktif kasa yok'],
  pl: ['Wybierz kasę', 'Zaksięguj gotówkę', 'Potwierdź przyjęcie jeszcze niezaksięgowanej gotówki.', 'Sprawdź kasę, płatność i okres, następnie odśwież stronę.', 'Brak aktywnej kasy w tej walucie'],
}

type Payment = {
  id: string
  amount: number
  currency: string
  paid_at: string
  link?: { entry_id: string; register_id: string }
}
type Register = { id: string; name: string; active: boolean; currency: string }
type Props = { workspaceId: string; invoiceId: string; number: string; locale: Locale }
const endpoint = '/api/kassenbuch/invoice-payments'

export function InvoiceCashPayments(props: Props) {
  const addons = useWorkspaceAddons()
  if (addons.workspaceId !== props.workspaceId || !addons.enabledAddonIds.includes('kassenbuch-de')) return null
  return <CashRows key={props.workspaceId + props.invoiceId} {...props} />
}

function CashRows({ workspaceId, invoiceId, number, locale }: Props) {
  const [rows, setRows] = useState<Payment[]>([])
  const [registers, setRegisters] = useState<Register[]>([])
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const addonName = addonFoundationDictionaries[locale]['addons.kassenbuchDe.title']
  const [choose, post, confirm, error, empty] = labels[locale]

  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint + '?' + new URLSearchParams({ workspaceId, invoiceId }), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error()
        const data = await response.json()
        setRegisters(data.registers)
        setRows(data.payments)
      }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [workspaceId, invoiceId])

  async function submit(row: Payment, register: Register, summary: string) {
    if (!window.confirm([confirm, number, summary, register.name].join('\n'))) return
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, invoiceId, paymentId: row.id, registerId: register.id,
          amount: row.amount, currency: row.currency, date: row.paid_at, confirmed: true }),
      })
      if (!response.ok) throw new Error()
      const { entryId } = await response.json()
      setRows(current => current.map(item => item === row
        ? { ...item, link: { entry_id: entryId, register_id: register.id } } : item))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (!rows.length && !failed) return null
  return <section className="mb-4 space-y-2 border-b pb-3 text-sm">
    <strong>{addonName}</strong>
    {rows.map(row => {
      const choices = registers.filter(r => r.active && r.currency === row.currency)
      const register = choices.find(r => r.id === selected[row.id])
      const summary = row.paid_at + ' · ' + row.amount.toLocaleString(locale, { minimumFractionDigits: 2 }) + ' ' + row.currency
      return <div key={row.id} className="flex flex-wrap items-center gap-2">
        <span>{summary}</span>
        {row.link ? <Link className="underline" href={'/kassenbuch?' + new URLSearchParams({
          registerId: row.link.register_id, entryId: row.link.entry_id, date: row.paid_at,
        })}>{registers.find(r => r.id === row.link?.register_id)?.name ?? addonName} ↗</Link>
          : choices.length ? <>
            <select className="max-w-full rounded-md border p-2" aria-label={choose + ': ' + summary}
              value={selected[row.id] ?? ''} disabled={busy}
              onChange={event => setSelected({ ...selected, [row.id]: event.target.value })}>
              <option value="">{choose}</option>
              {choices.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <Button type="button" size="sm" disabled={busy || !register}
              onClick={() => register && void submit(row, register, summary)}>{post}</Button>
          </> : <span>{empty}</span>}
      </div>
    })}
    {failed && <p role="alert" className="text-red-700">{error}</p>}
  </section>
}
