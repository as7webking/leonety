'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePathname } from 'next/navigation'
import { isStandalone } from '@/lib/pwa-display'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/contexts/i18n-context'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

const DISMISSED_KEY = 'leonety-install-dismissed'

export function PwaInstaller() {
  const pathname = usePathname()
  useEffect(() => {
    if (pathname === '/' && !location.search && !location.hash && isStandalone()) {
      location.replace('/app')
    }
  }, [pathname])
  const { t } = useI18n()
  const [mounted, setMounted] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [installed, setInstalled] = useState(false)

  const isIos = useMemo(() => {
    if (!mounted || typeof window === 'undefined') return false
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent)
  }, [mounted])

  useEffect(() => {
    if (typeof window === 'undefined') return

    const frame = window.requestAnimationFrame(() => {
      setMounted(true)
      setDismissed(window.localStorage.getItem(DISMISSED_KEY) === 'true')
      setInstalled(isStandalone())
    })

    const isDevelopment = process.env.NODE_ENV === 'development'

    const unregisterExistingWorkers = async () => {
      if (!('serviceWorker' in navigator)) return

      const registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.all(registrations.map((registration) => registration.unregister()))
    }

    if (isDevelopment) {
      unregisterExistingWorkers().catch((error) => {
        console.log('Service Worker cleanup failed:', error)
      })
    } else if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((registration) => {
          console.log('Service Worker registered:', registration)
        })
        .catch((error) => {
          console.log('Service Worker registration failed:', error)
        })
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }

    const handleAppInstalled = () => {
      setInstalled(true)
      setInstallPrompt(null)
      window.localStorage.setItem(DISMISSED_KEY, 'true')
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)

    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  const handleInstall = async () => {
    if (!installPrompt) return

    await installPrompt.prompt()
    const choice = await installPrompt.userChoice
    if (choice.outcome === 'accepted' || choice.outcome === 'dismissed') {
      setInstallPrompt(null)
      setDismissed(true)
      window.localStorage.setItem(DISMISSED_KEY, 'true')
    }
  }

  const handleDismiss = () => {
    setDismissed(true)
    window.localStorage.setItem(DISMISSED_KEY, 'true')
  }

  if (!mounted || installed || dismissed || (!installPrompt && !isIos)) {
    return null
  }

  return (
    <div data-pwa-installer className="no-print fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] z-[70] mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-4 shadow-lg md:left-auto md:right-[max(1rem,env(safe-area-inset-right))]">
      <p className="font-medium text-slate-950">{t('pwa.installTitle')}</p>
      <p className="mt-1 text-sm text-slate-600">
        {isIos && !installPrompt ? t('pwa.iosInstructions') : t('pwa.installDescription')}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {installPrompt && (
          <Button type="button" size="sm" onClick={() => void handleInstall()}>
            {t('pwa.installButton')}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={handleDismiss}>
          {t('common.dismiss')}
        </Button>
      </div>
    </div>
  )
}
