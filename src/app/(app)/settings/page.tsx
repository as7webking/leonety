'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Bell, BriefcaseBusiness, Building2, Contact, Mail, Plug, Scale, Settings2, UserRound } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components'
import { WorkspaceSettingsPanel } from '@/components/settings/workspace-settings-panel'
import { EmployeeNumberSettingsCard } from '@/components/settings/employee-number-settings'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useCompany } from '@/contexts/company-context'
import { useI18n } from '@/contexts/i18n-context'

export default function SettingsPage() {
  const { currentCompany } = useCompany()
  const { t } = useI18n()
  const [section, setSection] = useState('workspace')
  const business = currentCompany?.type === 'business'
  const active = !business && section === 'numbers' ? 'workspace' : section
  const sections = [
    { id: 'workspace', label: t('nav.workspace'), icon: Settings2 },
    ...(business ? [{ id: 'numbers', label: t('employeeNumber.title'), icon: Contact }] : []),
    { id: 'services', label: t('settings.connectedServices'), icon: Plug },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('settings.title')} description={t('settings.description')} className="pb-3 [&_p]:text-sm" />

      <div className="max-w-4xl space-y-3 [overflow-wrap:anywhere] [&_a]:h-auto [&_a]:min-h-10 [&_a]:max-w-full [&_a]:whitespace-normal [&_a]:text-left [&_button]:max-w-full [&_button]:whitespace-normal [&_.bg-card]:shadow-none [&_.bg-card>div:first-child]:p-4 [&_.bg-card>div:first-child]:pb-2 [&_.bg-card>div:nth-child(2)]:px-4 [&_.bg-card>div:nth-child(2)]:pb-4">
        <nav aria-label={t('settings.title')} className="flex flex-wrap gap-1 border-b pb-2">
          {sections.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-controls={`settings-${id}`}
              aria-pressed={active === id} onClick={() => setSection(id)}
              className="flex min-h-10 min-w-0 items-center gap-2 rounded-md px-3 py-1 text-left text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 aria-pressed:bg-blue-100 aria-pressed:text-blue-800">
              <Icon aria-hidden className="size-4 shrink-0" />{label}
            </button>
          ))}
        </nav>

        <div id="settings-workspace" hidden={active !== 'workspace'}>
          <WorkspaceSettingsPanel key={currentCompany?.id} />
          <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-[1_1_18rem]">
              <h2 className="text-sm font-semibold">{t('workspaceLegal.settingsTitle')}</h2>
              <p className="text-sm text-slate-600">{t('workspaceLegal.cardDescription')}</p>
            </div>
            <Button asChild variant="outline">
              <Link href="/app/settings/legal"><Scale className="size-4" />{t('workspaceLegal.openSettings')}</Link>
            </Button>
          </div>
        </div>

        {currentCompany?.type === 'business' && (
          <div id="settings-numbers" hidden={active !== 'numbers'}>
            <EmployeeNumberSettingsCard key={currentCompany.id} companyId={currentCompany.id} />
          </div>
        )}

        <div id="settings-services" className={active === 'services' ? 'grid gap-3' : 'hidden'}>
          <Card>
            <CardHeader>
              <CardTitle>{t('settings.connectedServices')}</CardTitle>
              <CardDescription>{t('settings.connectedServicesDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {currentCompany?.type === 'business' && (
                <Button asChild variant="outline"><Link href="/app/settings/integrations"><BriefcaseBusiness className="mr-2 h-4 w-4" />{t('settings.openIntegrations')}</Link></Button>
              )}
              <Button asChild variant="outline"><Link href="/app/settings/notifications"><Bell className="mr-2 h-4 w-4" />{t('settings.openNotifications')}</Link></Button>
              <Button asChild variant="outline"><Link href="/app/settings/mailbox"><Mail className="mr-2 h-4 w-4" />{t('mail.settingsTitle')}</Link></Button>
              <Button asChild variant="outline"><Link href="/app/workspaces"><Building2 className="mr-2 h-4 w-4" />{t('settings.manageWorkspaces')}</Link></Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('settings.accountProfile')}</CardTitle>
              <CardDescription>{t('settings.accountProfileDescription')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline"><Link href="/app/profile"><UserRound className="mr-2 h-4 w-4" />{t('settings.openProfile')}</Link></Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </PageContainer>
  )
}
