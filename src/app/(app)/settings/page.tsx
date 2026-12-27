'use client'

import Link from 'next/link'
import { Bell, BriefcaseBusiness, Building2, Mail, Scale, UserRound } from 'lucide-react'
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

  return (
    <PageContainer>
      <PageHeader title={t('settings.title')} description={t('settings.description')} className="pb-3 [&_p]:text-sm" />

      <div className="space-y-3 [overflow-wrap:anywhere] [&_a]:h-auto [&_a]:min-h-10 [&_a]:max-w-full [&_a]:whitespace-normal [&_a]:text-left [&_a>svg]:mr-0 max-sm:[&_a]:w-full max-sm:[&_a]:justify-start [&_button]:max-w-full [&_button]:whitespace-normal [&_.bg-card]:shadow-none [&_.bg-card>div:first-child]:p-4 [&_.bg-card>div:first-child]:pb-2 [&_.bg-card>div:nth-child(2)]:px-4 [&_.bg-card>div:nth-child(2)]:pb-4 [&_h3]:text-lg">
        <WorkspaceSettingsPanel />

        {currentCompany?.type === 'business' && <EmployeeNumberSettingsCard key={currentCompany.id} companyId={currentCompany.id} />}

        <Card>
          <CardHeader>
            <CardTitle>{t('workspaceLegal.settingsTitle')}</CardTitle>
            <CardDescription>{t('workspaceLegal.cardDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal text-left">
              <Link href="/app/settings/legal"><Scale className="mr-2 h-4 w-4" />{t('workspaceLegal.openSettings')}</Link>
            </Button>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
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
