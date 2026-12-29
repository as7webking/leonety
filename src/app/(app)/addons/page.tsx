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
import { catalogState } from '@/components/addons/catalog-state'
import { BookOpenCheck, Boxes, Search } from 'lucide-react'

type AddonId = (typeof builtInAddonRegistry)[number]['id']
type CatalogFilter = 'all' | 'active' | 'inactive' | 'planned'

function interpolate(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce((message, [key, value]) => message.replaceAll(`{${key}}`, String(value)), template)
}


const categoryLabelKeys: Record<BuiltInAddonCategory, string> = {
  finance: 'addons.category.finance',
  operations: 'addons.category.operations',
  productivity: 'addons.category.productivity',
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
  const catalog = builtInAddonRegistry.map((addon) => ({
    addon,
    ...catalogState(addon, loading || activationLoading || error ? undefined : activationById.get(addon.id), activationUsage?.remaining === 0),
  }))
  const visibleAddons = catalog.filter(({ addon, planned, active, inactive }) => {
    const matchesState = catalogFilter === 'all'
      || (catalogFilter === 'active' && active)
      || (catalogFilter === 'inactive' && inactive)
      || (catalogFilter === 'planned' && planned)
    const matchesCategory = categoryFilter === 'all' || addon.category === categoryFilter
    const searchable = [t(addon.titleKey), t(addon.descriptionKey), addon.version, addon.author, t(categoryLabelKeys[addon.category])]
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
    <PageContainer className="py-4 [overflow-wrap:anywhere]">
      <PageHeader className="pb-3" title={t('addons.catalog.title')} description={t('addons.catalog.description')} />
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
        <section className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-slate-200 py-2 text-sm" aria-label={t('addons.activationUsage.title')}>
          <div className="min-w-0 text-sm">
            <p className="font-medium text-slate-900">{t('addons.activationUsage.title')}</p>
            <p className="text-xs text-slate-500">{t('addons.activationUsage.scope')}</p>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-700 tabular-nums">
            <span>{interpolate(t('addons.activationUsage.used'), { used: activationUsage.used })}</span>
            <span>{interpolate(t('addons.activationUsage.limit'), {
              limit: activationUsage.limit ?? t('addons.activationUsage.unlimited'),
            })}</span>
            {activationUsage.remaining !== null && (
              <span>{interpolate(t('addons.activationUsage.remaining'), { remaining: activationUsage.remaining })}</span>
            )}
          </div>
          {activationUsage.limit !== null && (
            <Link href="/upgrade" className="inline-flex min-h-9 sm:ml-auto items-center rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
              {t('addons.activationUsage.upgrade')}
            </Link>
          )}
          {activationUsage.remaining === 0 && (
            <p className="basis-full text-xs text-amber-800" role="status">{t('addons.activationUsage.full')}</p>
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
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 grow basis-56">
          <label htmlFor="addon-search" className="sr-only">{t('addons.catalog.search')}</label>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-500" />
          <input
            id="addon-search"
            placeholder={t('addons.catalog.search')}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-9 w-full rounded-md border border-slate-300 bg-white pl-9 pr-2 text-sm placeholder:text-slate-500 text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          />
        </div>
        <div className="min-w-0 grow basis-44 sm:max-w-56">
          <label htmlFor="addon-category" className="sr-only">{t('addons.catalog.category')}</label>
          <select
            id="addon-category"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value as BuiltInAddonCategory | 'all')}
            className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          >
            <option value="all">{t('addons.catalog.categoryAll')}</option>
            {categories.map((category) => <option key={category} value={category}>{t(`addons.category.${category}`)}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label={t('addons.catalog.filters')}>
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
        </div>
        <span role="status" className="ml-auto self-center text-xs text-slate-500">{interpolate(t('addons.catalog.resultCount'), { count: visibleAddons.length })}</span>
      </div>
      <div className="divide-y divide-slate-200 border-y border-slate-200">
        {visibleAddons.map(({ addon, active, statusKey, reason, showEnabled, canActivate, canDeactivate }) => {
          const pending = pendingAddonId === addon.id
          const Icon = addon.id === 'kassenbuch-de' ? BookOpenCheck : Boxes
          return (
            <section
              key={addon.id}
              className={`border-l-2 px-3 py-3 sm:px-4 ${active ? 'border-emerald-500 bg-emerald-50/35' : 'border-transparent'}`}
              aria-labelledby={`addon-title-${addon.id}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 grow basis-96 items-start gap-3">
                  <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-700" aria-hidden="true">
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h2 id={`addon-title-${addon.id}`} className="text-sm font-semibold text-slate-950">{t(addon.titleKey)}</h2>
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${active ? 'text-emerald-800' : 'text-slate-600'}`}>
                        <span className={`size-1.5 rounded-full ${active ? 'bg-emerald-600' : 'bg-slate-400'}`} aria-hidden="true" />
                        {t(statusKey)}
                      </span>
                      {showEnabled && <span className="text-xs text-slate-600">{t('addons.status.enabled')}</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-slate-600">{t(addon.descriptionKey)}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {t(`addons.category.${addon.category}`)} <span aria-hidden="true">·</span> {t('addons.metadata').replace('{version}', addon.version).replace('{author}', addon.author)}
                    </p>
                    {reason && <p className="mt-1 text-xs text-amber-800" role="status">{t(reason)}</p>}
                    {saveError && <p className="mt-1 text-xs text-rose-700" role="alert">{t('addons.saveFailed')}</p>}
                  </div>
                </div>

                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                  <Link href={`/app/addons/${encodeURIComponent(addon.id)}`} className="inline-flex min-h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
                    {t('addons.catalog.details')}
                  </Link>
                  {active && addon.route && (
                    <Link href={addon.route} className="inline-flex min-h-9 items-center justify-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2">
                      {t('addons.open')}
                    </Link>
                  )}
                  {canActivate && (
                    <button
                      type="button"
                      disabled={pending}
                      className="inline-flex min-h-9 items-center justify-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
                      onClick={() => void handleActivation(addon.id, true)}
                    >
                      {pending ? t('addons.saving') : t('addons.activate')}
                    </button>
                  )}
                  {canDeactivate && (
                    <button
                      type="button"
                      disabled={pending}
                      className="inline-flex min-h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:cursor-wait disabled:opacity-60"
                      onClick={() => setDeactivationTarget(addon.id)}
                    >
                      {pending ? t('addons.saving') : t('addons.deactivate')}
                    </button>
                  )}
                </div>
              </div>
            </section>
          )
        })}
        {visibleAddons.length === 0 && (
          <p className="py-6 text-sm text-slate-600" role="status">{t('addons.catalog.noResults')}</p>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(targetAddon && targetActivation?.enabled && targetActivation.canManage)}
        title={t('addons.deactivateConfirm.title')}
        description={targetAddon ? t(targetAddon.details.deactivationKey) : ''}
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
