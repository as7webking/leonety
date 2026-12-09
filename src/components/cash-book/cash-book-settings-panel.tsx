'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/contexts/i18n-context'
import { builtInAddonRegistry } from '@/lib/addons/registry'
import { defaultCashBookSettings, formatCashBookReceiptNumberExample, type CashBookSettings } from '@/lib/cash-book-settings'

type RegisterOption = { id: string; name: string; currency: string; active: boolean }

export function CashBookSettingsPanel({
  workspaceId,
  registers,
  onSettingsLoaded,
}: {
  workspaceId: string
  registers: readonly RegisterOption[]
  onSettingsLoaded: (settings: CashBookSettings, workspaceId: string) => void
}) {
  const { t } = useI18n()
  const [settings, setSettings] = useState<CashBookSettings>({ ...defaultCashBookSettings })
  const [loaded, setLoaded] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [addonEnabled, setAddonEnabled] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState('')
  const activeWorkspaceRef = useRef(workspaceId)
  activeWorkspaceRef.current = workspaceId
  const addon = builtInAddonRegistry.find((entry) => entry.id === 'kassenbuch-de')

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoaded(false)
    setCanEdit(false)
    setError('')
    setSaved(false)
    setSaving(false)
    setLoadedWorkspaceId('')
    fetch(`/api/kassenbuch/settings?workspaceId=${encodeURIComponent(workspaceId)}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json().catch(() => null)
        if (!response.ok) throw new Error(payload?.error ?? 'settings_load_failed')
        if (!payload?.settings || typeof payload.settings !== 'object') throw new Error('settings_load_failed')
        return payload
      })
      .then((payload) => {
        if (!active) return
        setSettings(payload.settings as CashBookSettings)
        setCanEdit(payload.canEdit === true)
        setAddonEnabled(payload.addonEnabled === true)
        setLoadedWorkspaceId(workspaceId)
        setLoaded(true)
        onSettingsLoaded(payload.settings as CashBookSettings, workspaceId)
      })
      .catch(() => { if (active) setError('load') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [workspaceId, onSettingsLoaded, reloadKey])

  function update<K extends keyof CashBookSettings>(key: K, value: CashBookSettings[K]) {
    setSettings((current) => ({ ...current, [key]: value, persisted: current.persisted }))
    setSaved(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canEdit || saving) return
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const response = await fetch('/api/kassenbuch/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          defaultRegisterId: settings.defaultRegisterId,
          defaultReportingPeriod: settings.defaultReportingPeriod,
          receiptNumberPrefix: settings.receiptNumberPrefix,
          receiptNumberWidth: settings.receiptNumberWidth,
          printDensity: settings.printDensity,
          csvFormat: settings.csvFormat,
          reconciliationInput: settings.reconciliationInput,
          fiscalYearStartMonth: settings.fiscalYearStartMonth,
        }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.settings) throw new Error('settings_save_failed')
      if (activeWorkspaceRef.current !== workspaceId) return
      setSettings(payload.settings as CashBookSettings)
      setCanEdit(payload.canEdit === true)
      setAddonEnabled(payload.addonEnabled === true)
      setSaved(true)
      setLoadedWorkspaceId(workspaceId)
      onSettingsLoaded(payload.settings as CashBookSettings, workspaceId)
    } catch {
      if (activeWorkspaceRef.current === workspaceId) setError('save')
    } finally {
      if (activeWorkspaceRef.current === workspaceId) setSaving(false)
    }
  }

  const inputClass = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-800'
  const labelClass = 'grid min-w-0 gap-1.5 text-sm font-medium text-slate-700'
  const months = Array.from({ length: 12 }, (_, index) => index + 1)
  const workspaceLoaded = loaded && loadedWorkspaceId === workspaceId
  let receiptExample = 'KB-2026-000001'
  try { receiptExample = formatCashBookReceiptNumberExample(settings.receiptNumberPrefix, new Date().getFullYear(), settings.receiptNumberWidth) } catch { /* Keep the preview stable while the user edits an invalid prefix. */ }

  return (
    <details className="mb-6 border-b border-slate-200 pb-4">
      <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700">
        {t('cashBook.settingsTitle')}
      </summary>
      <div className="grid gap-4 pt-3">
        <p className="max-w-3xl text-sm text-slate-600">{t('cashBook.settingsDescription')}</p>
        {loading && <p className="text-sm text-slate-600" role="status">{t('addons.loading')}</p>}
        {error && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">
          <span>{t(error === 'load' ? 'cashBook.settingsLoadError' : 'cashBook.settingsSaveError')}</span>
          {error === 'load' && <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((value) => value + 1)}>{t('addons.retry')}</Button>}
        </div>}
        {workspaceLoaded && !settings.persisted && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">{t('cashBook.settingsNotPersisted')}</p>}
        {workspaceLoaded && <form onSubmit={save} className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className={labelClass}>{t('cashBook.defaultRegister')}
              <select className={inputClass} value={settings.defaultRegisterId ?? ''} disabled={!canEdit} onChange={(event) => update('defaultRegisterId', event.target.value || null)}>
                <option value="">{t('cashBook.noDefaultRegister')}</option>
                {registers.map((register) => <option key={register.id} value={register.id} disabled={!register.active}>{register.name} · {register.currency}</option>)}
              </select>
            </label>
            <label className={labelClass}>{t('cashBook.defaultPeriod')}
              <select className={inputClass} value={settings.defaultReportingPeriod} disabled={!canEdit} onChange={(event) => update('defaultReportingPeriod', event.target.value as CashBookSettings['defaultReportingPeriod'])}>
                <option value="current_month">{t('cashBook.periodCurrentMonth')}</option>
                <option value="previous_month">{t('cashBook.periodPreviousMonth')}</option>
                <option value="current_year">{t('cashBook.periodCurrentYear')}</option>
                <option value="all_dates">{t('cashBook.periodAllDates')}</option>
              </select>
            </label>
            <label className={labelClass}>{t('cashBook.fiscalYearMonth')}
              <select className={inputClass} value={settings.fiscalYearStartMonth} disabled={!canEdit} onChange={(event) => update('fiscalYearStartMonth', Number(event.target.value))}>
                {months.map((month) => <option key={month} value={month}>{t(`cashBook.month${month}`)}</option>)}
              </select>
            </label>
            <label className={labelClass}>{t('cashBook.receiptPrefix')}
              <input className={inputClass} value={settings.receiptNumberPrefix} maxLength={24} disabled={!canEdit} onChange={(event) => update('receiptNumberPrefix', event.target.value)} />
            </label>
            <label className={labelClass}>{t('cashBook.receiptWidth')}
              <input className={inputClass} type="number" min="1" max="12" step="1" inputMode="numeric" value={settings.receiptNumberWidth} disabled={!canEdit} onChange={(event) => update('receiptNumberWidth', Number(event.target.value))} />
            </label>
            <label className={labelClass}>{t('cashBook.printDensity')}
              <select className={inputClass} value={settings.printDensity} disabled={!canEdit} onChange={(event) => update('printDensity', event.target.value as CashBookSettings['printDensity'])}>
                <option value="standard">{t('cashBook.printStandard')}</option><option value="compact">{t('cashBook.printCompact')}</option>
              </select>
            </label>
            <label className={labelClass}>{t('cashBook.csvPreference')}
              <select className={inputClass} value={settings.csvFormat} disabled={!canEdit} onChange={(event) => update('csvFormat', event.target.value as CashBookSettings['csvFormat'])}>
                <option value="standard">{t('cashBook.csvStandard')}</option><option value="german">{t('cashBook.csvGerman')}</option>
              </select>
            </label>
            <label className={labelClass}>{t('cashBook.reconciliationPreference')}
              <select className={inputClass} value={settings.reconciliationInput} disabled={!canEdit} onChange={(event) => update('reconciliationInput', event.target.value as CashBookSettings['reconciliationInput'])}>
                <option value="manual">{t('cashBook.reconciliationManual')}</option><option value="denominations">{t('cashBook.reconciliationDenominations')}</option>
              </select>
            </label>
            <div className="min-w-0 rounded-md border border-slate-200 p-3 text-sm">
              <p className="font-medium text-slate-800">{t('cashBook.receiptFormatPreview')}</p>
              <p className="mt-1 break-all font-mono text-slate-700">{receiptExample}</p>
            </div>
          </div>
          <p className="text-sm text-slate-600">{t('cashBook.receiptFormatNote')}</p>
          <div className="rounded-md border border-slate-200 p-3">
            <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.historicalAccessTitle')}</h3>
            <p className="mt-1 text-sm text-slate-700">{t(addonEnabled ? 'cashBook.historicalAccessEnabled' : 'cashBook.historicalAccessDisabled')}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <section className="rounded-md border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.addonInformation')}</h3>
              <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
                <dt className="text-slate-600">{t('cashBook.installedVersion')}</dt><dd>{addon?.version ?? '—'}</dd>
                <dt className="text-slate-600">{t('cashBook.documentation')}</dt>
                <dd>{addon?.documentationReference
                  ? <Link className="underline underline-offset-2" href={addon.documentationReference}>{addon.documentationReference}</Link>
                  : t('cashBook.documentationUnavailable')}</dd>
              </dl>
            </section>
            <section className="rounded-md border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">{t('cashBook.manageActivation')}</h3>
              <Link href="/app/addons" className="mt-2 inline-flex min-h-9 items-center font-medium text-slate-900 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700">
                {t('cashBook.manageActivation')}
              </Link>
            </section>
          </div>
          {canEdit && <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={saving || !loaded}>{saving ? t('addons.loading') : t('cashBook.saveSettings')}</Button>
            {saved && <span className="text-sm text-emerald-700" role="status">{t('cashBook.savedSettings')}</span>}
          </div>}
          {!canEdit && addonEnabled && workspaceLoaded && <p className="text-sm text-amber-900">
            {t('addons.entitlementSelection.restricted')} <Link href="/app/addons" className="font-medium underline underline-offset-2">{t('addons.entitlementSelection.manage')}</Link>
          </p>}
        </form>}
      </div>
    </details>
  )
}
