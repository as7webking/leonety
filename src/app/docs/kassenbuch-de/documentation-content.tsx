'use client'

import Link from 'next/link'
import { AlertCircle, ArrowLeft, BookOpen } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components'
import { useI18n } from '@/contexts/i18n-context'
import { builtInAddonRegistry } from '@/lib/addons/registry'
import { KassenbuchGuide } from '@/components/addons/kassenbuch-guide'

const addon = builtInAddonRegistry.find((item) => item.id === 'kassenbuch-de')!

export function KassenbuchDocumentationContent() {
  const { t } = useI18n()

  return (
    <PageContainer className="max-w-4xl">
      <PageHeader title={t(addon.titleKey)} description={t(addon.details.descriptionKey)}>
        <Link href="/app/addons" className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50">
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('kassenbuch.docs.catalogLink')}
        </Link>
      </PageHeader>

      <div className="space-y-6">
        <section role="status" className="flex gap-3 border-l-4 border-amber-500 bg-amber-50 p-4 text-amber-950">
          <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="font-semibold">{t('kassenbuch.docs.availabilityTitle')}</h2>
            <p className="mt-1 text-sm leading-6">{t('kassenbuch.docs.availabilityBody')}</p>
          </div>
        </section>

        <section className="border-b border-slate-200 pb-6">
          <div className="mb-3 flex items-center gap-2">
            <BookOpen className="size-5 text-slate-600" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-slate-950">{t('addons.details.documentation')}</h2>
          </div>
          <KassenbuchGuide />
        </section>

        <section className="border-b border-slate-200 pb-6">
          <h2 className="text-lg font-semibold text-slate-950">{t('addons.details.features')}</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-700">
            {addon.details.featureKeys.map((key) => <li key={key}>{t(key)}</li>)}
          </ul>
        </section>

        <section className="grid gap-5 sm:grid-cols-2">
          <div>
            <h2 className="font-semibold text-slate-950">{t('addons.details.activation')}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">{t(addon.details.activationKey)}</p>
          </div>
          <div>
            <h2 className="font-semibold text-slate-950">{t('addons.details.deactivation')}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">{t(addon.details.deactivationKey)}</p>
          </div>
        </section>

        <section className="border-t border-slate-200 pt-5">
          <h2 className="font-semibold text-slate-950">{t('addons.details.dataRetention')}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">{t(addon.details.retentionKey)}</p>
          <p className="mt-3 text-xs leading-5 text-slate-600">{t('kassenbuch.docs.scopeNote')}</p>
        </section>
      </div>
    </PageContainer>
  )
}
