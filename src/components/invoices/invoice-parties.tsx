'use client'

import { useI18n } from '@/contexts/i18n-context'
import { Button } from '@/components/ui/button'
import type { invoiceParties } from '@/lib/offline-drafts'

type Parties = ReturnType<typeof invoiceParties>
const copy = {
  en: ['Sender', 'Recipient', 'Refresh from records', 'Replace invoice details and payment terms?', 'Invoice email (not your sign-in email)'],
  de: ['Absender', 'Empfänger', 'Stammdaten aktualisieren', 'Rechnungsdaten und Zahlungsbedingungen ersetzen?', 'Rechnungs-E-Mail (nicht die Anmeldeadresse)'],
  ru: ['Отправитель', 'Получатель', 'Обновить из справочников', 'Заменить реквизиты и условия оплаты?', 'Email для счетов (не для входа)'],
  uk: ['Відправник', 'Одержувач', 'Оновити з довідників', 'Замінити реквізити й умови оплати?', 'Email для рахунків (не для входу)'],
  tr: ['Gönderen', 'Alıcı', 'Kayıtlardan yenile', 'Fatura bilgileri ve ödeme koşulları değiştirilsin mi?', 'Fatura e-postası (giriş adresi değil)'],
  pl: ['Nadawca', 'Odbiorca', 'Odśwież z kartoteki', 'Zastąpić dane faktury i warunki płatności?', 'Email do faktur (nie do logowania)'],
  fr: ['Émetteur', 'Destinataire', 'Actualiser depuis les fiches', 'Remplacer les coordonnées et les conditions de paiement ?', 'E-mail de facturation (pas de connexion)'],
}

export function InvoiceParties({ value, change, refresh, disabled, offline, paymentTerms }: {
  value: Parties; change: (next: Parties) => void; refresh: (confirm: (next: Parties, terms: string) => boolean) => void; paymentTerms: string; disabled: boolean; offline: boolean
}) {
  const { locale, t } = useI18n()
  const labels = copy[locale]
  const sender = {
    legal_name: 'workspaceLegal.legalName', legal_form: 'contracts.party.legalForm',
    legal_representative: 'workspaceLegal.representative', legal_email: '', legal_phone: 'workspaceLegal.phone',
    legal_street: 'workspaceLegal.street', legal_house_number: 'workspaceLegal.houseNumber',
    legal_postal_code: 'workspaceLegal.postalCode', legal_city: 'workspaceLegal.city', legal_country_code: 'workspaceLegal.country',
    tax_number: 'contracts.party.taxNumber', vat_id: 'workspaceLegal.vatId',
    account_holder: 'invoiceSettings.accountHolder', bank_name: 'invoiceSettings.bankName', iban: '', bic: '',
  }
  const buyer = {
    name: 'clients.name', client_company: 'clients.clientCompany', email: 'clients.email', phone: 'clients.phone',
    street: 'workspaceLegal.street', house_number: 'workspaceLegal.houseNumber', postal_code: 'workspaceLegal.postalCode',
    city: 'workspaceLegal.city', country: 'workspaceLegal.country', tax_number: 'contracts.party.taxNumber', vat_id: 'workspaceLegal.vatId',
  }
  function confirmRefresh(next: Parties, terms: string) {
    const extra = {
      commercial_register: 'workspaceLegal.commercialRegister', register_court: 'workspaceLegal.registerCourt',
      registration_number: 'workspaceLegal.registrationNumber', professional_regulatory_info: 'workspaceLegal.regulatoryInformation',
      additional_legal_text: 'workspaceLegal.additionalLegalText',
    }
    const changes: string[] = []
    function compare<K extends keyof Parties>(side: K, title: string, names: Record<keyof Parties[K], string>) {
      const fields = (Object.keys(names) as Array<keyof Parties[K] & string>)
        .filter(key => key !== 'id' && value[side][key] !== next[side][key])
        .map(key => key === 'legal_email' ? labels[4] : names[key] ? t(names[key]) : key.toUpperCase())
      if (fields.length) changes.push(title + ': ' + fields.join(', '))
    }
    compare('sender', labels[0], { ...sender, ...extra })
    compare('buyer', labels[1], { ...buyer, id: '' })
    if (paymentTerms !== terms) changes.push(t('invoiceSettings.paymentTerms'))
    return !changes.length || window.confirm([labels[3], ...changes].join('\n\n'))
  }

  function fields<K extends keyof Parties>(side: K, keys: Partial<Record<keyof Parties[K], string>>) {
    return <div className="grid gap-3 pt-3 sm:grid-cols-2 lg:grid-cols-3">
      {(Object.keys(keys) as Array<keyof Parties[K] & string>).map(key =>
        <label key={key} className="grid min-w-0 gap-1 text-sm">
          {key === 'legal_email' ? labels[4] : keys[key] ? t(keys[key]) : key.toUpperCase()}
          <input disabled={disabled} type={key.endsWith('email') ? 'email' : 'text'} autoComplete="off"
            className="min-w-0 rounded-md border px-3 py-2" value={String(value[side][key])}
            onInvalid={event => event.currentTarget.closest('details')?.setAttribute('open', '')}
            onChange={event => change({ ...value, [side]: { ...value[side], [key]: event.target.value } })} />
        </label>)}
    </div>
  }
  return <div className="divide-y border-y text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2 py-2">
      <a href="/app/settings/legal" target="_blank" rel="noopener noreferrer" className="text-primary underline">{t('workspaceLegal.openSettings')}</a>
      <Button type="button" size="sm" variant="outline" disabled={offline || disabled}
        onClick={() => refresh(confirmRefresh)}>{labels[2]}</Button>
    </div>
    <details className="py-3"><summary className="cursor-pointer break-words font-medium">{labels[0]}: {value.sender.legal_name || '…'}</summary>
      {fields('sender', sender)}
    </details>
    {value.buyer.id && <details className="py-3"><summary className="cursor-pointer break-words font-medium">{labels[1]}: {value.buyer.name}</summary>
      {fields('buyer', buyer)}
    </details>}
  </div>
}
