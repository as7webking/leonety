import type { ReactNode } from 'react'
import { AppSidebar } from '@/components/app-shell/app-sidebar'
import { MobileDrawerClient } from '@/components/app-shell/mobile-drawer-client'

export function AppNavigationShell({ children }: { children: ReactNode }) {
  return (
    <div data-app-shell className="min-h-screen w-full min-w-0 max-w-full overflow-x-clip bg-slate-50">
      <AppSidebar />
      <MobileDrawerClient />
      <main className="w-full min-w-0 max-w-full pt-[calc(3.5rem+env(safe-area-inset-top))] xl:pl-60 xl:pt-0">
        {children}
      </main>
    </div>
  )
}
