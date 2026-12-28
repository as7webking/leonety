'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Boxes } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'
import { useWorkspaceAddons } from '@/contexts/workspace-addon-context'
import type { BuiltInAddonDefinition } from '@/lib/addons/registry'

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
  const atLimit = activationUsage?.remaining === 0 && !state?.enabled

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
    <PageContainer>
      <nav aria-label={t('addons.catalog.title')} className="mb-4 flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <Link href="/app/addons" className="rounded underline underline-offset-2 focus-visible:ring-2">{t('addons.catalog.title')}</Link>
        <span aria-hidden="true">/</span><span aria-current="page">{t(addon.titleKey)}</span>
      </nav>
      <div className="flex items-start gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-white text-slate-700" aria-hidden="true"><Boxes className="size-5" /></span>
        <PageHeader title={t(addon.titleKey)} description={t(addon.descriptionKey)} />
      </div>
      {loading && <p role="status">{t('addons.loading')}</p>}
      {error && <div role="alert" className="mb-4 text-rose-800">{t('addons.loadFailed')} <button className={actionClass} onClick={() => void refresh()}>{t('addons.retry')}</button></div>}
      {!currentCompany && !loading && <p>{t('addons.noWorkspace')}</p>}
      <section className="mb-5 flex flex-wrap items-center gap-2 border-y border-slate-200 py-3">
        {state?.lifecycle === 'deactivated' && addon.id === 'kassenbuch-de' && addon.route && (
          <Link className={actionClass} href={addon.route}>{t('cashBook.history')}</Link>
        )}
        {state?.canOpen && addon.route && <Link className={primaryClass} href={addon.route}>{t('addons.open')}</Link>}
        {!loading && !error && state?.canManage && state.canEnable && !state.enabled && (
          <button type="button" className={primaryClass} disabled={pending || atLimit} onClick={() => void change(true)}>{pending ? t('addons.saving') : t('addons.activate')}</button>
        )}
        {!loading && !error && state?.canManage && state.enabled && state.available && (
          <button type="button" className={actionClass} disabled={pending} onClick={() => setConfirm(true)}>{t('addons.deactivate')}</button>
        )}
        {(restricted || atLimit) && <p role="status" className="text-sm text-amber-800">{t('addons.entitlementSelection.restricted')}</p>}
        {(restricted || atLimit) && activationUsage?.limit != null && <Link className={actionClass} href="/app/upgrade">{t('addons.activationUsage.upgrade')}</Link>}
        {saveError && <p role="alert" className="text-sm text-rose-800">{t('addons.saveFailed')}</p>}
      </section>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
        <div className="space-y-5 text-sm text-slate-700">
          <section><h2 className="font-semibold text-slate-950">{t('addons.details.detailedDescription')}</h2><p className="mt-1">{t(addon.details.descriptionKey)}</p></section>
          <section><h2 className="font-semibold text-slate-950">{t('addons.details.features')}</h2><ul className="mt-1 list-disc space-y-1 pl-5">{addon.details.featureKeys.map((key) => <li key={key}>{t(key)}</li>)}</ul></section>
          <section><h2 className="font-semibold text-slate-950">{t('addons.details.dataRetention')}</h2><p className="mt-1">{t(addon.details.retentionKey)}</p></section>
          <section><h2 className="font-semibold text-slate-950">{t('addons.details.deactivation')}</h2><p className="mt-1">{t(addon.details.deactivationKey)}</p></section>
          <section className="flex flex-wrap gap-3">
            {documentation && <a className={actionClass} href={documentation} rel="noreferrer">{t('addons.details.documentation')}</a>}
            {changelog && <a className={actionClass} href={changelog} rel="noreferrer">{t('addons.details.changelog')}</a>}
          </section>
        </div>
        <aside className="space-y-3 border-t border-slate-200 pt-3 text-sm lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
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
            <p>{t('addons.activationUsage.remaining').replace('{remaining}', activationUsage.remaining === null ? t('addons.activationUsage.unlimited') : String(activationUsage.remaining))}</p>
          </div>}
          <section><h2 className="font-semibold">{t('addons.details.activation')}</h2><p>{t(addon.details.activationKey)}</p></section>
          <section><h2 className="font-semibold">{t('addons.details.permissions')}</h2><p>{addon.requiredPermissions.map(() => t('addons.details.permission.workspace.owner')).join(', ') || t('addons.details.none')}</p></section>
          <section><h2 className="font-semibold">{t('addons.details.dependencies')}</h2><p>{addon.dependencies.map((id) => {
            const dependency = id === addon.id ? addon : undefined
            return dependency ? t(dependency.titleKey) : id
          }).join(', ') || t('addons.details.none')}</p></section>
          {!changelog && <p className="text-slate-500">{t('addons.details.changelog')}: {t('addons.details.notProvided')}</p>}
        </aside>
      </div>
      <ConfirmDialog open={confirm} title={t('addons.deactivateConfirm.title')} description={t(addon.details.deactivationKey)}
        confirmLabel={t('addons.deactivate')} cancelLabel={t('common.cancel')} destructive
        errorMessage={saveError ? t('addons.saveFailed') : undefined}
        onCancel={() => setConfirm(false)} onConfirm={() => change(false)} />
    </PageContainer>
  )
}
