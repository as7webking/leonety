'use client'

import Link from 'next/link'
import { useState } from 'react'
import { KassenbuchGuide } from './kassenbuch-guide'
import { ArrowUpRight, BookOpenCheck, Boxes } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { useWorkspaceAddons } from '@/contexts/workspace-addon-context'
import { builtInAddonRegistry, type BuiltInAddonDefinition } from '@/lib/addons/registry'

function safeReference(reference: string | null) {
  if (!reference) return null
  if (reference.startsWith('/') && !reference.startsWith('//') && !reference.includes('\\')) return reference
  try {
    const url = new URL(reference)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

const summaryClass = 'cursor-pointer rounded py-3 font-semibold text-slate-950 marker:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-700'
const actionClass = 'inline-flex min-h-10 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-50'
const primaryClass = 'inline-flex min-h-10 items-center justify-center rounded-md bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 disabled:opacity-50'

export function AddonDetails({ addon }: { addon: BuiltInAddonDefinition }) {
  const { t } = useI18n()
  const { currentCompany } = useCompany()
  const { activations, loading, error, saveError, activationUsage, setEnabled, refresh } = useWorkspaceAddons()
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const state = activations.find((entry) => entry.addonId === addon.id)
  const documentation = safeReference(addon.documentationReference)
  const changelog = safeReference(addon.changelogReference)
  const status = state?.available ? 'addons.status.available'
    : state?.lifecycle === 'unavailable' || addon.status === 'unavailable' ? 'addons.status.unavailable'
      : addon.status === 'planned' ? 'addons.status.planned' : 'addons.status.unknown'
  const workspaceStatus = !state ? 'addons.status.unknown' : state.enabled
    ? 'addons.details.activationStatus.active' : state.lifecycle === 'deactivated'
      ? 'addons.details.activationStatus.inactive' : 'addons.details.activationStatus.notActivated'
  const restricted = state?.lifecycle === 'restricted-by-entitlement' || Boolean(state?.enabled && !state.operational)
  const Icon = addon.id === 'kassenbuch-de' ? BookOpenCheck : Boxes
  const atLimit = addon.countsTowardActivationLimit && state?.available && activationUsage?.remaining === 0 && !state?.enabled

  async function change(enabled: boolean) {
    if (pending) return
    setPending(true)
    try {
      await setEnabled(addon.id, enabled)
      setConfirm(false)
    } catch {
      // The workspace provider exposes the failure.
    } finally {
      setPending(false)
    }
  }

  return (
    <PageContainer className="py-4 [overflow-wrap:anywhere]">
      <nav aria-label={t('addons.catalog.title')} className="mb-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <Link href="/app/addons" className="rounded underline underline-offset-2 focus-visible:ring-2">{t('addons.catalog.title')}</Link>
        <span aria-hidden="true">/</span><span aria-current="page">{t(addon.titleKey)}</span>
      </nav>
      <div className="flex items-start gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-700" aria-hidden="true"><Icon className="size-5" /></span>
        <PageHeader className="min-w-0 pb-3" title={t(addon.titleKey)} description={t(addon.descriptionKey)} />
      </div>
      {loading && <p role="status">{t('addons.loading')}</p>}
      {error && <div role="alert" className="mb-4 text-rose-800">{t('addons.loadFailed')} <button className={actionClass} onClick={() => void refresh()}>{t('addons.retry')}</button></div>}
      {!currentCompany && !loading && <p>{t('addons.noWorkspace')}</p>}
      <section className="mb-3 flex flex-wrap items-center gap-2 empty:hidden">
        {documentation && (
          <a className={actionClass} href={documentation} rel="noreferrer">
            {t('addons.details.documentation')} <ArrowUpRight aria-hidden="true" className="ml-1 size-4" />
          </a>
        )}
        {state?.lifecycle === 'deactivated' && addon.id === 'kassenbuch-de' && addon.route && (
          <Link className={actionClass} href={addon.route}>{t('cashBook.history')}</Link>
        )}
        {state?.canOpen && addon.route && state.operational && state.available && state.enabled && !loading && !error && <Link className={primaryClass} href={addon.route}>{t('addons.open')}</Link>}
        {!loading && !error && state?.canManage && state.canEnable && state.available && !state.enabled && (
          <button type="button" className={primaryClass} disabled={pending || atLimit} onClick={() => void change(true)}>{pending ? t('addons.saving') : t('addons.activate')}</button>
        )}
        {!loading && !error && state?.canManage && state.enabled && state.available && (
          <button type="button" className={actionClass} disabled={pending} onClick={() => setConfirm(true)}>{t('addons.deactivate')}</button>
        )}
        {(restricted || atLimit) && <p role="status" className="text-sm text-amber-800">{t(atLimit ? 'addons.activationLimitReached' : 'addons.entitlementSelection.restricted')}</p>}
        {(restricted || atLimit) && activationUsage?.limit != null && <Link className={actionClass} href="/app/upgrade">{t('addons.activationUsage.upgrade')}</Link>}
        {saveError && <p role="alert" className="text-sm text-rose-800">{t('addons.saveFailed')}</p>}
      </section>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <div className="min-w-0 divide-y divide-slate-200 border-y border-slate-200 text-sm text-slate-700">
          <details open>
            <summary className={summaryClass}>{t('addons.details.overview')}</summary>
            <div className="space-y-3 pb-3 leading-6">
              <section><h2 className="font-semibold text-slate-950">{t('addons.details.detailedDescription')}</h2><p className="mt-1">{t(addon.details.descriptionKey)}</p></section>
              <section><h2 className="font-semibold text-slate-950">{t('addons.details.features')}</h2><ul className="mt-1 list-disc space-y-1 pl-5">{addon.details.featureKeys.map((key) => <li key={key}>{t(key)}</li>)}</ul></section>
              <section><h2 className="font-semibold text-slate-950">{t('addons.details.dataRetention')}</h2><p className="mt-1">{t(addon.details.retentionKey)}</p></section>
              <section><h2 className="font-semibold text-slate-950">{t('addons.details.deactivation')}</h2><p className="mt-1">{t(addon.details.deactivationKey)}</p></section>
            </div>
          </details>
          {addon.id === 'kassenbuch-de' && <details>
            <summary className={summaryClass}>{t('addons.details.documentation')}</summary>
            <div className="pb-3"><KassenbuchGuide /></div>
          </details>}
          <details>
            <summary className={summaryClass}>{t('addons.details.changelog')}</summary>
            <div className="space-y-2 pb-3">
              <p className="font-semibold">{t('addons.details.version')} {addon.version} · {t(status)}</p>
              {addon.id === 'kassenbuch-de' && addon.version === '1.0.0' && <p>{t('kassenbuch.docs.versionNote')}</p>}
              {changelog
                ? <a className={actionClass} href={changelog} rel="noreferrer">{t('addons.details.changelog')}</a>
                : <p className="text-slate-600">{t('addons.details.historyNote')}</p>}
            </div>
          </details>
        </div>
        <aside className="min-w-0 space-y-3 text-sm lg:border-l lg:border-slate-200 lg:pl-4">
          <dl className="space-y-2">
            {[
              ['addons.details.version', addon.version],
              ['addons.details.developer', addon.author],
              ['addons.details.category', t(`addons.category.${addon.category}`)],
              ['addons.details.availability', t(status)],
              ['addons.details.workspaceStatus', t(workspaceStatus)],
            ].map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt className="text-slate-500">{t(label)}</dt><dd className="text-right font-medium">{value}</dd></div>)}
          </dl>
          <section><h2 className="font-semibold">{t('addons.details.entitlements')}</h2><p>{t(addon.countsTowardActivationLimit ? 'addons.details.standardSlot' : 'addons.details.none')}</p></section>
          {activationUsage && <div className="space-y-1">
            <p>{t('addons.activationUsage.used').replace('{used}', String(activationUsage.used))}</p>
            <p>{t('addons.activationUsage.limit').replace('{limit}', activationUsage.limit === null ? t('addons.activationUsage.unlimited') : String(activationUsage.limit))}</p>
            {activationUsage.remaining !== null && <p>{t('addons.activationUsage.remaining').replace('{remaining}', String(activationUsage.remaining))}</p>}
          </div>}
          <section><h2 className="font-semibold">{t('addons.details.activation')}</h2><p>{t(addon.details.activationKey)}</p></section>
          <section><h2 className="font-semibold">{t('addons.details.permissions')}</h2><p>{addon.requiredPermissions.map(() => t('addons.details.permission.workspace.owner')).join(', ') || t('addons.details.none')}</p></section>
          <section><h2 className="font-semibold">{t('addons.details.dependencies')}</h2><p>{addon.dependencies.map((id) => {
            const dependency = builtInAddonRegistry.find((entry) => entry.id === id)
            return dependency ? t(dependency.titleKey) : id
          }).join(', ') || t('addons.details.none')}</p></section>
        </aside>
      </div>
      <ConfirmDialog open={confirm} title={t('addons.deactivateConfirm.title')} description={t(addon.details.deactivationKey)}
        confirmLabel={t('addons.deactivate')} cancelLabel={t('common.cancel')} destructive
        errorMessage={saveError ? t('addons.saveFailed') : undefined}
        onCancel={() => setConfirm(false)} onConfirm={() => change(false)} />
    </PageContainer>
  )
}
