'use client'

import Link from 'next/link'
import { AppSearch } from '@/components/app-search'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Logo } from '@/components/logo'
import { T } from '@/components/t'
import { ProfileMenuClient } from '@/components/app-shell/profile-menu-client'
import { WorkspaceSelectorClient } from '@/components/app-shell/workspace-selector-client'
import { NavigationList } from '@/components/app-shell/navigation-list'
import { AssistantLauncher } from '@/components/ai-assistant-widget'

export function AppSidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 border-r border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] xl:flex xl:flex-col" aria-labelledby="app-sidebar-label">
      <span id="app-sidebar-label" className="sr-only"><T k="nav.appNavigation" /></span>
      <div className="flex h-14 shrink-0 items-center border-b border-slate-200 px-4">
        <Link href="/app/dashboard" className="flex items-center gap-3">
          <Logo size="md" />
          <span className="font-semibold text-slate-950">Leonety</span>
        </Link>
      </div>

      <div className="shrink-0 space-y-2 border-b border-slate-200 p-3">
        <WorkspaceSelectorClient />
        <AppSearch commandLauncher />
      </div>

      <NavigationList />

      <div className="shrink-0 space-y-2 border-t border-slate-200 p-3">
        <div className="flex items-center justify-between gap-2">
          <LanguageSwitcher />
          <AssistantLauncher />
        </div>
        <ProfileMenuClient />
      </div>
    </aside>
  )
}
