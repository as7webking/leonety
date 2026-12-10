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
import { Boxes, ChevronDown } from 'lucide-react'

type AddonId = (typeof builtInAddonRegistry)[number]['id']
type CatalogFilter = 'all' | 'active' | 'inactive' | 'planned'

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
  const [detailsAddonId, setDetailsAddonId] = useState<AddonId | null>(null)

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
          (() => {
            const activation = activations.find((item) => item.addonId === addon.id)
            const statePending = activationLoading || error || !activation
            const available = Boolean(activation?.available)
            const enabled = Boolean(activation?.enabled)
            const restricted = Boolean(activation && (
              activation.lifecycle === 'restricted-by-entitlement'
              || (activation.enabled && !activation.operational)
            ))
            const pending = pendingAddonId === addon.id
            const atLimit = !enabled && activationUsage?.remaining === 0
            const detailsOpen = detailsAddonId === addon.id
            const detailsId = `addon-details-${addon.id}`
            const detailsHeadingId = `${detailsId}-heading`
            const activationStatusKey = statePending
              ? 'addons.status.unknown'
              : enabled
                ? 'addons.details.activationStatus.active'
                : activation?.lifecycle === 'restricted-by-entitlement'
                  ? 'addons.status.restricted'
                  : activation?.lifecycle === 'deactivated'
                    ? 'addons.details.activationStatus.inactive'
                    : 'addons.details.activationStatus.notActivated'
            const availabilityKey = statePending
              ? 'addons.status.unknown'
              : available
                ? 'addons.status.available'
                : activation?.lifecycle === 'unavailable' || addon.status === 'unavailable'
                  ? 'addons.status.unavailable'
                  : 'addons.status.planned'
            const detailsUrl = documentationHref(addon.documentationReference)
            const changelogUrl = documentationHref(addon.changelogReference)
            const canActivate = Boolean(activation?.canManage && activation.canEnable && available && !enabled)
            const canDeactivate = Boolean(activation?.canManage && activation.enabled && available)

            return (
              <section
                key={addon.id}
                className={`border-l-2 px-3 py-3 sm:px-4 ${enabled && activation?.operational ? 'border-emerald-500 bg-emerald-50/35' : 'border-transparent'}`}
                aria-labelledby={`addon-title-${addon.id}`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700" aria-hidden="true">
                      <Boxes className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h2 id={`addon-title-${addon.id}`} className="text-sm font-semibold text-slate-950">{t(addon.titleKey)}</h2>
                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${available ? 'text-emerald-800' : 'text-slate-600'}`}>
                          <span className={`size-1.5 rounded-full ${available ? 'bg-emerald-600' : 'bg-slate-400'}`} aria-hidden="true" />
                          {t(availabilityKey)}
                        </span>
                        {!statePending && (
                          <span className="text-xs text-slate-500">
                            <span aria-hidden="true">· </span>{t(enabled ? 'addons.status.enabled' : 'addons.status.disabled')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-sm text-slate-600">{t(addon.descriptionKey)}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {t(`addons.category.${addon.category}`)} <span aria-hidden="true">·</span> {t('addons.metadata').replace('{version}', addon.version).replace('{author}', addon.author)}
                      </p>
                      {restricted && (
                        <p className="mt-1 text-xs text-amber-800" role="status">{t('addons.entitlementSelection.restricted')}</p>
                      )}
                      {!available && enabled && activation && (
                        <p className="mt-1 text-xs text-amber-800" role="status">{t('addons.enabledButUnavailable')}</p>
                      )}
                      {!statePending && activation?.lifecycle === 'restricted-by-entitlement' && !enabled && (
                        <p className="mt-1 text-xs text-amber-800" role="status">{atLimit ? t('addons.activationLimitReached') : t('addons.entitlementSelection.restricted')}</p>
                      )}
                      {saveError && <p className="mt-1 text-xs text-rose-700" role="alert">{t('addons.saveFailed')}</p>}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                    {activation?.canOpen && addon.route && (
                      <Link href={addon.route} className="inline-flex min-h-9 items-center justify-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2">
                        {t('addons.open')}
                      </Link>
                    )}
                    {canActivate && (
                      <button
                        type="button"
                        disabled={pending || atLimit}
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
                    {restricted && activationUsage?.limit !== null && activationUsage?.limit !== undefined && (
                      <Link href="/upgrade" className="inline-flex min-h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
                        {t('addons.activationUsage.upgrade')}
                      </Link>
                    )}
                    <button
                      type="button"
                      aria-expanded={detailsOpen}
                      aria-controls={detailsId}
                      className="inline-flex min-h-9 items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                      onClick={() => setDetailsAddonId(detailsOpen ? null : addon.id)}
                    >
                      {t('addons.catalog.details')}
                      <ChevronDown className={`size-4 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {detailsOpen && (
                  <div
                    id={detailsId}
                    role="region"
                    aria-labelledby={detailsHeadingId}
                    className="ml-[3.25rem] mt-3 grid gap-4 border-t border-slate-200 pt-4 text-sm text-slate-700 sm:grid-cols-2"
                  >
                    <div className="sm:col-span-2">
                      <h3 id={detailsHeadingId} className="font-semibold text-slate-950">{t(addon.titleKey)}</h3>
                      <h4 className="mt-3 text-xs font-semibold uppercase text-slate-500">{t('addons.details.detailedDescription')}</h4>
                      <p className="mt-1 max-w-4xl">{t(addon.details.descriptionKey)}</p>
                    </div>

                    <dl className="grid content-start gap-2 sm:grid-cols-2">
                      <div><dt className="text-xs text-slate-500">{t('addons.details.version')}</dt><dd className="font-medium">{addon.version}</dd></div>
                      <div><dt className="text-xs text-slate-500">{t('addons.details.developer')}</dt><dd className="font-medium">{addon.author}</dd></div>
                      <div><dt className="text-xs text-slate-500">{t('addons.details.category')}</dt><dd className="font-medium">{t(categoryLabelKeys[addon.category])}</dd></div>
                      <div><dt className="text-xs text-slate-500">{t('addons.details.availability')}</dt><dd className="font-medium">{t(availabilityKey)}</dd></div>
                      <div className="sm:col-span-2"><dt className="text-xs text-slate-500">{t('addons.details.workspaceStatus')}</dt><dd className="font-medium">{t(activationStatusKey)}</dd></div>
                    </dl>

                    <div>
                      <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.features')}</h4>
                      <ul className="mt-1 list-disc space-y-1 pl-5">
                        {addon.details.featureKeys.map((featureKey) => <li key={featureKey}>{t(featureKey)}</li>)}
                      </ul>
                    </div>

                    <div className="space-y-3">
                      <section>
                        <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.permissions')}</h4>
                        <p className="mt-1">{addon.requiredPermissions.length
                          ? addon.requiredPermissions.map((permission) => permission === 'workspace:owner'
                            ? t('addons.details.permission.workspace.owner')
                            : t('addons.details.notProvided')).join(', ')
                          : t('addons.details.none')}</p>
                      </section>
                      <section>
                        <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.entitlements')}</h4>
                        <p className="mt-1">{addon.requiredEntitlements.length
                          ? addon.requiredEntitlements.map((entitlement) => t(`addons.details.entitlement.${entitlement}`)).join(', ')
                          : t('addons.details.none')}</p>
                        {addon.countsTowardActivationLimit && <p className="mt-1 text-xs text-slate-600">{t('addons.details.standardSlot')}</p>}
                      </section>
                      <section>
                        <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.dependencies')}</h4>
                        <p className="mt-1">{addon.dependencies.length
                          ? addon.dependencies.map((dependencyId) => {
                            const dependency = builtInAddonRegistry.find((item) => item.id === dependencyId)
                            return dependency ? t(dependency.titleKey) : dependencyId
                          }).join(', ')
                          : t('addons.details.none')}</p>
                      </section>
                    </div>

                    <section>
                      <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.activation')}</h4>
                      <p className="mt-1">{t(addon.details.activationKey)}</p>
                      <h4 className="mt-3 text-xs font-semibold uppercase text-slate-500">{t('addons.details.deactivation')}</h4>
                      <p className="mt-1">{t(addon.details.deactivationKey)}</p>
                    </section>

                    <section>
                      <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.dataRetention')}</h4>
                      <p className="mt-1">{t(addon.details.retentionKey)}</p>
                    </section>

                    <section className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
                      <div>
                        <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.documentation')}</h4>
                        {detailsUrl ? detailsUrl.startsWith('/') ? (
                          <Link href={detailsUrl} className="mt-1 inline-flex min-h-8 items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">{t('addons.catalog.documentation')}</Link>
                        ) : (
                          <a href={detailsUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-8 items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">{t('addons.catalog.documentation')}</a>
                        ) : <p className="mt-1">{t('addons.details.notProvided')}</p>}
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold uppercase text-slate-500">{t('addons.details.changelog')}</h4>
                        {changelogUrl ? changelogUrl.startsWith('/') ? (
                          <Link href={changelogUrl} className="mt-1 inline-flex min-h-8 items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">{t('addons.details.changelog')}</Link>
                        ) : (
                          <a href={changelogUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-8 items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">{t('addons.details.changelog')}</a>
                        ) : <p className="mt-1">{t('addons.details.notProvided')}</p>}
                      </div>
                    </section>
                    {restricted && <p className="sm:col-span-2 text-amber-800" role="status">{t('addons.entitlementSelection.restricted')}</p>}
                  </div>
                )}
              </section>
            )
          })()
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
