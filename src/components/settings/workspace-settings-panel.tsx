'use client'

import { useEffect, useRef, useState } from 'react'
import { AddressAutocomplete } from '@/components/address-autocomplete'
import { AppSelect } from '@/components/app-select'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { type AppMode } from '@/lib/app-mode'
import { loadCompanyBranding, saveCompanyBranding } from '@/lib/company-branding'
import { currencyOptions, normalizeCurrencyCode } from '@/lib/currency'

export function WorkspaceSettingsPanel() {
  const { currentCompany, refreshCompanies } = useCompany()
  const { t } = useI18n()
  const logoInputRef = useRef<HTMLInputElement | null>(null)
  const [name, setName] = useState('')
  const [mode, setMode] = useState<AppMode>('personal')
  const [currency, setCurrency] = useState('USD')
  const [logo, setLogo] = useState('')
  const [address, setAddress] = useState('')
  const [email, setEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!currentCompany) return
    const branding = loadCompanyBranding(currentCompany.id)
    setName(currentCompany.name)
    setMode(currentCompany.type)
    setCurrency(normalizeCurrencyCode(currentCompany.currency ?? 'USD'))
    setLogo(branding.logo)
    setAddress(branding.address)
    setEmail(branding.email)
    setMessage('')
    setError(false)
  }, [currentCompany])

  const persistBranding = (overrides: Partial<ReturnType<typeof loadCompanyBranding>> = {}) => {
    if (!currentCompany) return
    saveCompanyBranding(currentCompany.id, {
      logo,
      address,
      email,
      ...overrides,
    })
  }

  const handleLogoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError(true)
      setMessage(t('settings.saveFailed'))
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const nextLogo = typeof reader.result === 'string' ? reader.result : ''
      setLogo(nextLogo)
      persistBranding({ logo: nextLogo })
    }
    reader.readAsDataURL(file)
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!currentCompany || !name.trim()) return

    setSaving(true)
    setMessage('')
    setError(false)
    try {
      const modeChanged = mode !== currentCompany.type
      const response = await fetch('/api/workspaces', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: currentCompany.id,
          name: name.trim(),
          type: mode,
          currency,
        }),
      })
      const data = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(data.error || 'workspace_update_failed')

      persistBranding()
      await refreshCompanies(currentCompany.id)
      setMessage(modeChanged ? t('settings.modeSaved') : t('settings.workspaceSaved'))
    } catch {
      setError(true)
      setMessage(t('settings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  if (!currentCompany) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.workspaceTitle')}</CardTitle>
          <CardDescription>{t('settings.workspaceDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">{t('settings.noWorkspace')}</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <form onSubmit={handleSave} className="min-w-0 max-w-full">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('settings.workspaceTitle')}</CardTitle>
          <CardDescription>{t('settings.workspaceDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <fieldset aria-describedby="workspace-mode-help" className="min-w-0 space-y-2">
            <legend className="text-sm font-semibold text-slate-950">{t('settings.modeTitle')}</legend>
            <div className="inline-flex max-w-full flex-wrap gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5">
              {(['personal', 'business'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  aria-pressed={mode === value}
                  className="min-h-9 flex-auto rounded px-4 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 aria-pressed:bg-blue-100 aria-pressed:text-blue-800"
                >
                  {t(`settings.${value}Mode`)}
                </button>
              ))}
            </div>
            <p aria-live="polite" className="text-sm text-slate-600">{t(`settings.${mode}ModeDescription`)}</p>
            <p id="workspace-mode-help" className="text-xs text-slate-600">{t('settings.modeVisibilityNotice')}</p>
          </fieldset>

          <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2">
            <label className="min-w-0 space-y-1">
              <span className="text-sm font-medium">{t('profile.workspaceName')}</span>
              <input value={name} onChange={(event) => setName(event.target.value)} required className="h-10 w-full min-w-0 max-w-full rounded-md border border-slate-300 px-3 text-sm" />
            </label>
            <label className="min-w-0 space-y-1">
              <span className="text-sm font-medium">{t('profile.workspaceCurrency')}</span>
              <AppSelect
                ariaLabel={t('profile.workspaceCurrency')}
                className="[&>button]:min-h-10 [&>button]:shadow-none [&_.truncate]:whitespace-normal [&_.truncate]:text-clip [&_.truncate]:overflow-visible [&_.truncate]:[overflow-wrap:anywhere]"
                value={currency}
                onChange={(value) => setCurrency(normalizeCurrencyCode(value))}
                options={currencyOptions.map((option) => ({ value: option.code, label: `${option.code} - ${option.label}` }))}
              />
            </label>
          </div>

          {mode === 'business' && (
            <div className="space-y-3">
              <div className="grid min-w-0 items-center gap-3 border-t pt-3 sm:grid-cols-2">
                <div className="flex flex-wrap items-end gap-3">
                  {logo ? (
                    <img src={logo} alt={name} className="h-14 w-14 rounded-md object-contain" />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-md bg-slate-100 text-lg font-semibold text-slate-500">{name.slice(0, 1).toUpperCase()}</div>
                  )}
                  <div>
                    <span className="block text-sm font-medium">{t('profile.companyLogo')}</span>
                    <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogoChange} className="hidden" />
                    <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => logoInputRef.current?.click()}>{t('common.chooseFile')}</Button>
                  </div>
                  {logo && <Button type="button" variant="outline" size="sm" onClick={() => { setLogo(''); persistBranding({ logo: '' }) }}>{t('common.delete')}</Button>}
                </div>
                <label className="min-w-0 space-y-1"><span className="text-sm font-medium">{t('profile.companyEmail')}</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 px-3 text-sm" /></label>
              </div>

              <div className="block space-y-1">
                <label htmlFor="workspace-address" className="text-sm font-medium">{t('profile.companyAddress')}</label>
                <AddressAutocomplete
                  onSelect={(suggestion) => {
                    const nextAddress = [
                      [suggestion.street, suggestion.houseNumber].filter(Boolean).join(' '),
                      [suggestion.postalCode, suggestion.city].filter(Boolean).join(' '),
                      suggestion.state,
                      suggestion.country,
                    ].filter(Boolean).join('\n')
                    setAddress(nextAddress)
                  }}
                />
                <textarea id="workspace-address" value={address} onChange={(event) => setAddress(event.target.value)} className="min-h-20 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" placeholder={t('profile.companyAddressPlaceholder')} />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={saving}>{saving ? t('common.loading') : t('common.saveChanges')}</Button>
            {error ? <p role="alert" className="text-sm font-medium text-red-800">{message}</p>
              : <p role="status" className="text-sm text-green-800">{message}</p>}
          </div>
        </CardContent>
      </Card>
    </form>
  )
}
