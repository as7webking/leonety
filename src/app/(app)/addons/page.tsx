'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { PageContainer, PageHeader } from '@/components'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { useWorkspaceAddons } from '@/contexts/workspace-addon-context'
import { builtInAddonRegistry, type BuiltInAddonCategory } from '@/lib/addons/registry'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { getAddonActivationKey } from '@/lib/addon-entitlements'

type AddonId = (typeof builtInAddonRegistry)[number]['id']
type CatalogFilter = 'all' | 'active' | 'inactive' | 'planned'

const lifecycleLabelKeys = {
  available: 'addons.status.available',
  activated: 'addons.status.enabled',
  deactivated: 'addons.status.disabled',
  planned: 'addons.status.planned',
  unavailable: 'addons.status.unavailable',
  'restricted-by-entitlement': 'addons.status.restricted',
} as const

function interpolate(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce((message, [key, value]) => message.replaceAll(`{${key}}`, String(value)), template)
}

function documentationHref(reference: string | null) {
  if (!reference) return null
  if (reference.startsWith('/') && !reference.startsWith('//')) return reference
  try {
    const url = new URL(reference)
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

export default function AddonsPage() {
  const { currentCompany, currentCompanyId, loading } = useCompany()
  const { t } = useI18n()
  const {
    activations,
    loading: activationLoading,
    error,
    saveError,
    activationLimitReached,
    activationUsage,
    operationalSelectionRequired,
    selectedActivationKeys,
    operationalChoices,
    refresh,
    setEnabled,
    setOperationalSelection,
  } = useWorkspaceAddons()
  const [pendingAddonId, setPendingAddonId] = useState<string | null>(null)
  const [deactivationTarget, setDeactivationTarget] = useState<AddonId | null>(null)
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<BuiltInAddonCategory | 'all'>('all')
  const [search, setSearch] = useState('')
  const [selectionDraft, setSelectionDraft] = useState<string[]>([])
  const [selectionSaving, setSelectionSaving] = useState(false)
  const [selectionError, setSelectionError] = useState(false)

  useEffect(() => {
    setDeactivationTarget(null)
    setPendingAddonId(null)
  }, [currentCompanyId])

  useEffect(() => {
    setSelectionDraft(selectedActivationKeys)
  }, [selectedActivationKeys, currentCompanyId])

  const targetAddon = builtInAddonRegistry.find((addon) => addon.id === deactivationTarget)
  const targetActivation = activations.find((activation) => activation.addonId === deactivationTarget)
  const activationById = new Map(activations.map((activation) => [activation.addonId, activation]))
  const categories = [...new Set(builtInAddonRegistry.map((addon) => addon.category))]
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const visibleAddons = builtInAddonRegistry.filter((addon) => {
    const activation = activationById.get(addon.id)
    const planned = addon.status === 'planned'
    const active = Boolean(activation?.enabled && activation.available && activation.canOpen)
    const matchesState = catalogFilter === 'all'
      || (catalogFilter === 'active' && active)
      || (catalogFilter === 'inactive' && !planned && !active)
      || (catalogFilter === 'planned' && planned)
    const matchesCategory = categoryFilter === 'all' || addon.category === categoryFilter
    const searchable = [t(addon.titleKey), t(addon.descriptionKey), addon.version, addon.author, t(`addons.category.${addon.category}`)]
      .join(' ')
      .toLocaleLowerCase()
    return matchesState && matchesCategory && (!normalizedSearch || searchable.includes(normalizedSearch))
  })
  const canFilterActivationState = Boolean(currentCompany && !loading && !activationLoading && !error)

  async function handleActivation(addonId: AddonId, enabled: boolean) {
    setPendingAddonId(addonId)
    try {
      await setEnabled(addonId, enabled)
      if (!enabled) setDeactivationTarget(null)
    } catch {
      // The provider exposes the safe localized failure state.
    } finally {
      setPendingAddonId(null)
    }
  }

  async function saveOperationalSelection() {
    setSelectionSaving(true)
    setSelectionError(false)
    try {
      await setOperationalSelection(operationalChoices
        .filter((choice) => selectionDraft.includes(getAddonActivationKey(choice)))
        .map(({ workspaceId, addonId }) => ({ workspaceId, addonId })))
    } catch {
      setSelectionError(true)
    } finally {
      setSelectionSaving(false)
    }
  }

  return (
    <PageContainer>
      <PageHeader title={t('addons.catalog.title')} description={t('addons.catalog.description')} />
      {!loading && !currentCompany && (
        <p className="mb-5 rounded-md border border-slate-200 px-4 py-3 text-sm text-slate-600">
          {t('addons.noWorkspace')}
        </p>
      )}
      {currentCompany && activationLoading && (
        <p className="mb-5 text-sm text-slate-600" role="status">{t('addons.loading')}</p>
      )}
      {currentCompany && error && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
          <span>{t('addons.loadFailed')}</span>
          <button type="button" className="min-h-10 rounded-md border border-rose-300 px-3 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700" onClick={() => void refresh()}>
            {t('addons.retry')}
          </button>
        </div>
      )}
      {builtInAddonRegistry.length === 0 && !loading && (
        <p className="rounded-md border border-slate-200 px-4 py-3 text-sm text-slate-600" role="status">
          {t('addons.catalog.empty')}
        </p>
      )}
      {currentCompany && activationLimitReached && (
        <p className="mb-4 text-sm text-amber-800" role="alert">{t('addons.activationLimitReached')}</p>
      )}
      {currentCompany && !activationLoading && !error && activationUsage && (
        <section className="mb-5 flex flex-col gap-3 border-y border-slate-200 py-3 sm:flex-row sm:items-center sm:justify-between" aria-label={t('addons.activationUsage.title')}>
          <div className="min-w-0 text-sm">
            <p className="font-medium text-slate-900">{t('addons.activationUsage.title')}</p>
            <p className="text-xs text-slate-500">{t('addons.activationUsage.scope')}</p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
              <span>{interpolate(t('addons.activationUsage.used'), { used: activationUsage.used })}</span>
              <span>{interpolate(t('addons.activationUsage.limit'), {
                limit: activationUsage.limit === null ? t('addons.activationUsage.unlimited') : activationUsage.limit,
              })}</span>
              <span>{interpolate(t('addons.activationUsage.remaining'), {
                remaining: activationUsage.remaining === null ? t('addons.activationUsage.unlimited') : activationUsage.remaining,
              })}</span>
            </div>
            {activationUsage.remaining === 0 && (
              <p className="mt-1 text-amber-800" role="status">{t('addons.activationUsage.full')}</p>
            )}
          </div>
          {activationUsage.limit !== null && (
            <Link href="/upgrade" className="inline-flex min-h-10 w-fit shrink-0 items-center rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
              {t('addons.activationUsage.upgrade')}
            </Link>
          )}
        </section>
      )}
      {currentCompany && !activationLoading && !error && activationUsage && operationalSelectionRequired && (
        <section className="mb-5 border-b border-amber-300 bg-amber-50 px-4 py-4" aria-labelledby="addon-operational-selection-title">
          <h2 id="addon-operational-selection-title" className="text-sm font-semibold text-amber-950">{t('addons.entitlementSelection.title')}</h2>
          <p className="mt-1 text-sm text-amber-900">{t('addons.entitlementSelection.description')}</p>
          <p className="mt-1 text-xs text-amber-900">{interpolate(t('addons.entitlementSelection.count'), {
            selected: selectionDraft.length,
            limit: activationUsage.limit ?? 0,
          })}</p>
          <div className="mt-3 divide-y divide-amber-200 border-y border-amber-200">
            {operationalChoices.map((choice) => {
              const key = getAddonActivationKey(choice)
              const checked = selectionDraft.includes(key)
              const addon = builtInAddonRegistry.find((entry) => entry.id === choice.addonId)
              const atLimit = activationUsage.limit !== null && selectionDraft.length >= activationUsage.limit
              return (
                <label key={key} className="flex min-h-12 items-center gap-3 py-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={selectionSaving || (!checked && atLimit)}
                    onChange={(event) => setSelectionDraft((current) => event.target.checked
                      ? [...current, key]
                      : current.filter((item) => item !== key))}
                    className="size-4 shrink-0 accent-slate-900"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{addon ? t(addon.titleKey) : choice.addonId}</span>
                    <span className="block text-xs text-slate-600">{choice.workspaceName}</span>
                  </span>
                </label>
              )
            })}
          </div>
          {selectionError && <p className="mt-2 text-sm text-rose-800" role="alert">{t('addons.entitlementSelection.saveFailed')}</p>}
          <button
            type="button"
            disabled={selectionSaving || selectionDraft.length > (activationUsage.limit ?? 0)}
            onClick={() => void saveOperationalSelection()}
            className="mt-3 inline-flex min-h-10 items-center rounded-md bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {selectionSaving ? t('addons.entitlementSelection.saving') : t('addons.entitlementSelection.save')}
          </button>
        </section>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(12rem,1fr)_minmax(10rem,15rem)]">
        <div>
          <label htmlFor="addon-search" className="mb-1 block text-xs font-medium text-slate-600">{t('addons.catalog.search')}</label>
          <input
            id="addon-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          />
        </div>
        <div>
          <label htmlFor="addon-category" className="mb-1 block text-xs font-medium text-slate-600">{t('addons.catalog.category')}</label>
          <select
            id="addon-category"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value as BuiltInAddonCategory | 'all')}
            className="min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          >
            <option value="all">{t('addons.catalog.categoryAll')}</option>
            {categories.map((category) => <option key={category} value={category}>{t(`addons.category.${category}`)}</option>)}
          </select>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('addons.catalog.filters')}>
        {(['all', 'active', 'inactive', 'planned'] as const).map((filter) => (
          <button
            key={filter}
            type="button"
            aria-pressed={catalogFilter === filter}
            disabled={['active', 'inactive'].includes(filter) && !canFilterActivationState}
            onClick={() => setCatalogFilter(filter)}
            className={`min-h-9 rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:cursor-not-allowed disabled:opacity-50 ${catalogFilter === filter ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {t(`addons.catalog.filter.${filter}`)}
          </button>
        ))}
        <span className="ml-auto self-center text-xs text-slate-500">{interpolate(t('addons.catalog.resultCount'), { count: visibleAddons.length })}</span>
      </div>
      <div className="divide-y divide-slate-200 border-y border-slate-200">
        {visibleAddons.map((addon) => (
          <section key={addon.id} className="flex flex-col gap-3 py-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-950">{t(addon.titleKey)}</h2>
              <p className="mt-1 text-sm text-slate-600">{t(addon.descriptionKey)}</p>
              <p className="mt-2 text-xs font-medium text-slate-500">{t(`addons.category.${addon.category}`)}</p>
              <p className="mt-1 text-xs text-slate-500">
                {t('addons.metadata').replace('{version}', addon.version).replace('{author}', addon.author)}
              </p>
              {addon.documentationReference && documentationHref(addon.documentationReference) ? (
                documentationHref(addon.documentationReference)?.startsWith('/') ? (
                  <Link href={documentationHref(addon.documentationReference)!} className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-slate-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
                    {t('addons.catalog.documentation')}
                  </Link>
                ) : (
                  <a href={documentationHref(addon.documentationReference)!} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-slate-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
                    {t('addons.catalog.documentation')}
                  </a>
                )
              ) : (
                <p className="mt-2 text-xs text-slate-500">{t('addons.catalog.documentationUnavailable')}</p>
              )}
              {currentCompany && !loading && !activationLoading && !error && (() => {
                const activation = activations.find((item) => item.addonId === addon.id)
                if (!activation) return null
                const pending = pendingAddonId === addon.id
                const canToggle = activation.canManage && (activation.canEnable || activation.enabled)
                const atLimit = !activation.enabled && activationUsage?.remaining === 0
                return (
                  <>
                    <p className="mt-3 text-sm text-slate-600">
                      {t(lifecycleLabelKeys[activation.lifecycle])}
                      {!activation.available && activation.enabled ? ` · ${t('addons.enabledButUnavailable')}` : ''}
                    </p>
                    {activation.enabled && !activation.operational && (
                      <p className="mt-1 text-sm text-amber-800" role="status">{t('addons.entitlementSelection.restricted')}</p>
                    )}
                    {saveError && <p className="mt-2 text-sm text-rose-700" role="alert">{t('addons.saveFailed')}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {canToggle && (
                        <button
                          type="button"
                          disabled={pending || atLimit}
                          className="min-h-10 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:cursor-wait disabled:opacity-60"
                          onClick={() => activation.enabled
                            ? setDeactivationTarget(addon.id)
                            : void handleActivation(addon.id, true)}
                        >
                          {pending ? t('addons.saving') : activation.enabled ? t('addons.deactivate') : t('addons.activate')}
                        </button>
                      )}
                      {activation.canOpen && addon.route && (
                        <Link href={addon.route} className="inline-flex min-h-10 items-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2">
                          {t('addons.open')}
                        </Link>
                      )}
                    </div>
                  </>
                )
              })()}
            </div>
            <span className="inline-flex w-fit shrink-0 items-center rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600">
              {(() => {
                const activation = activations.find((item) => item.addonId === addon.id)
                if (activationLoading || error || !activation) return t('addons.status.unknown')
                if (activation.enabled && !activation.operational) return t('addons.status.restricted')
                if (activation.available) return t('addons.status.available')
                return t(activation.lifecycle === 'unavailable' ? 'addons.status.unavailable' : 'addons.status.planned')
              })()}
            </span>
          </section>
        ))}
        {visibleAddons.length === 0 && (
          <p className="py-6 text-sm text-slate-600" role="status">{t('addons.catalog.noResults')}</p>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(targetAddon && targetActivation?.enabled && targetActivation.canManage)}
        title={t('addons.deactivateConfirm.title')}
        description={targetAddon ? t('addons.deactivateConfirm.description') : ''}
        errorMessage={saveError ? t('addons.saveFailed') : undefined}
        confirmLabel={t('addons.deactivate')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={() => setDeactivationTarget(null)}
        onConfirm={() => targetAddon ? handleActivation(targetAddon.id, false) : undefined}
      />
    </PageContainer>
  )
}
