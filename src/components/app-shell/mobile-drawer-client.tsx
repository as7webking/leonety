'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Menu, Search, X } from 'lucide-react'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Logo } from '@/components/logo'
import { ProfileMenuClient } from '@/components/app-shell/profile-menu-client'
import { WorkspaceSelectorClient } from '@/components/app-shell/workspace-selector-client'
import { NavigationList } from './navigation-list'
import { AssistantLauncher } from '@/components/ai-assistant-widget'
import { useI18n } from '@/contexts/i18n-context'
import { trapFocusWithin } from '@/lib/dialog-focus'
import { useBodyScrollLock } from '@/hooks/use-body-scroll-lock'
import {
  shouldCloseNavigationDrawer,
  type NavigationSwipe,
} from '@/lib/mobile-navigation-gesture'

export function MobileDrawerClient() {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const { t } = useI18n()
  const gestureRef = useRef<Pick<NavigationSwipe, 'startX' | 'startY'> | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const drawerRef = useRef<HTMLElement | null>(null)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  useBodyScrollLock(open)

  const openDrawer = useCallback(() => {
    setOpen(true)
  }, [])

  const closeDrawer = useCallback(() => {
    setOpen(false)
  }, [])

  const beginGesture = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return
    gestureRef.current = { startX: event.clientX, startY: event.clientY }
    if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId)
  }

  const finishCloseGesture = (event: React.PointerEvent<HTMLElement>) => {
    const start = gestureRef.current
    gestureRef.current = null
    if (!start) return
    const swipe = { ...start, endX: event.clientX, endY: event.clientY }
    if (shouldCloseNavigationDrawer(swipe)) closeDrawer()
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setOpen(false)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [pathname])

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1280px)')
    const handleDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setOpen(false)
      }
    }
    desktop.addEventListener('change', handleDesktop)
    return () => desktop.removeEventListener('change', handleDesktop)
  }, [])

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement as HTMLElement | null
    closeButtonRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDrawer()
      } else if (event.key === 'Tab' && drawerRef.current) {
        trapFocusWithin(drawerRef.current, event)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      previousFocus?.focus()
    }
  }, [closeDrawer, open])

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center justify-between border-b border-slate-200 bg-white/95 pb-0 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] backdrop-blur xl:hidden">
        <Link href="/app/dashboard" className="flex items-center gap-2" onClick={() => setOpen(false)}>
          <Logo size="md" className="h-9 w-9" />
          <span className="font-semibold text-slate-950">Leonety</span>
        </Link>
        <div className="flex items-center gap-1">
          <AssistantLauncher />
          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700"
            onClick={() => window.dispatchEvent(new Event('leonety:open-command'))}
            aria-label={t('search.label')}
          >
            <Search className="h-5 w-5" />
          </button>
          <button
            ref={menuButtonRef}
            aria-expanded={open}
            aria-haspopup="dialog"
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700"
            onClick={openDrawer}
            aria-label={t('nav.openMenu')}
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </header>

      {open && <div className="fixed inset-0 z-[70] max-w-full overflow-hidden xl:hidden">
        <div
          className="absolute inset-0 bg-slate-950/40"
          onClick={closeDrawer}
        />
        <aside
          ref={drawerRef}
          className="absolute inset-y-0 left-0 flex flex-col w-[calc(100%-0.75rem)] max-w-80 touch-pan-y overflow-y-auto overscroll-contain bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl"
          aria-labelledby="mobile-app-navigation-label"
          aria-modal="true"
          role="dialog"
          onPointerDown={beginGesture}
          onPointerUp={finishCloseGesture}
          onPointerCancel={() => { gestureRef.current = null }}
        >
          <span id="mobile-app-navigation-label" className="sr-only">{t('nav.mobileAppNavigation')}</span>
          <div className="flex shrink-0 h-[calc(3.5rem+env(safe-area-inset-top))] items-center justify-between border-b border-slate-200 pb-0 pl-[max(1rem,env(safe-area-inset-left))] pr-4 pt-[env(safe-area-inset-top)]">
            <Link href="/app/dashboard" className="flex items-center gap-2" onClick={() => setOpen(false)}>
              <Logo size="md" className="h-9 w-9" />
              <span className="font-semibold text-slate-950">Leonety</span>
            </Link>
            <button ref={closeButtonRef} type="button" className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100" onClick={closeDrawer} aria-label={t('nav.closeMenu')}>
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="shrink-0 border-b border-slate-200 py-2 pl-[max(1rem,env(safe-area-inset-left))] pr-4">
            <WorkspaceSelectorClient />
          </div>
          <NavigationList onNavigate={closeDrawer} />
          <div className="shrink-0 space-y-2 border-t border-slate-200 py-3 pl-[max(1rem,env(safe-area-inset-left))] pr-4">
            <div className="[&>div>div]:w-full"><LanguageSwitcher /></div>
            <ProfileMenuClient />
          </div>
        </aside>
      </div>}
    </>
  )
}
