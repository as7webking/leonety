'use client'

import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useI18n } from '@/contexts/i18n-context'
import { Logo } from '@/components/logo'
import { useStandalone } from '@/hooks/use-standalone'

export function Footer() {
  const { t } = useI18n()
  const pathname = usePathname()
  const installed = useStandalone()
  const isAuthPage = pathname === '/login' || pathname === '/reset-password'
  const isAppPage = pathname === '/app' || pathname.startsWith('/app/') || pathname === '/kassenbuch'

  if (isAuthPage) {
    return (
      <footer className="border-t border-slate-200 bg-white py-5">
        <div className="mx-auto flex w-[90%] max-w-7xl flex-col items-center justify-between gap-2 text-sm text-slate-500 sm:flex-row">
          <div className="flex items-center gap-2">
            <Logo size="sm" />
            <span className="font-medium text-slate-700">Leonety</span>
          </div>
          <p>© 2026 Leonety. {t('footer.rights')}</p>
        </div>
      </footer>
    )
  }

  if (isAppPage || installed) {
    return (
      <footer data-app-footer className={`bg-slate-50 pb-[env(safe-area-inset-bottom)] print:hidden ${isAppPage ? 'xl:pl-60' : ''}`}>
        <div className="mx-4 flex flex-wrap-reverse items-center justify-center gap-x-4 border-t border-slate-200 py-2 text-xs text-slate-500 sm:justify-between sm:mx-6">
          <p>© 2026 Leonety. {t('footer.rights')}</p>
          <div className="flex flex-wrap justify-center gap-x-4 text-slate-600">
            <Link href="/privacy" className="py-2 hover:underline">{t('legal.privacy')}</Link>
            <Link href="/terms" className="py-2 hover:underline">{t('legal.terms')}</Link>
            <Link href="/impressum" className="py-2 hover:underline">{t('legal.impressum')}</Link>
            {!isAppPage && <a href="/#product" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 py-2 hover:underline">
              {t('public.product')} <ExternalLink size={14} aria-hidden="true" />
            </a>}
          </div>
        </div>
      </footer>
    )
  }

  return (
    <footer className="mt-auto border-t border-slate-200 bg-white py-12">
          <div className="container mx-auto px-4">
            <div className="grid gap-8 md:grid-cols-4">
              <div>
                <div className="flex items-center gap-3 mb-4">
                  <Logo size="md" />
                  <span className="text-lg font-semibold">Leonety</span>
                </div>
                <p className="text-sm text-slate-600">{t('footer.description')}</p>
              </div>
              <div>
                <p className="font-semibold text-slate-900 mb-4">{t('footer.product')}</p>
                <ul className="space-y-2 text-sm text-slate-600">
                  <li><Link href="/#features" className="hover:text-slate-900 transition">{t('footer.features')}</Link></li>
                  <li><Link href="/pricing" className="hover:text-slate-900 transition">{t('footer.pricing')}</Link></li>
                  <li><Link href="/signup" className="hover:text-slate-900 transition">{t('footer.getStarted')}</Link></li>
                </ul>
              </div>
              <div>
                <p className="font-semibold text-slate-900 mb-4">{t('footer.support')}</p>
                <ul className="space-y-2 text-sm text-slate-600">
                  <li><Link href="/#faq" className="hover:text-slate-900 transition">{t('public.helpCenter')}</Link></li>
                  <li><Link href="/#support" className="hover:text-slate-900 transition">{t('footer.contact')}</Link></li>
                  <li><a href="mailto:admin@ahmedsultanline.com" className="hover:text-slate-900 transition">{t('footer.emailUs')}</a></li>
                </ul>
              </div>
              <div>
                <p className="font-semibold text-slate-900 mb-4">{t('footer.legal')}</p>
                <ul className="space-y-2 text-sm text-slate-600">
                  <li><Link href="/privacy" className="hover:text-slate-900 transition">{t('legal.privacy')}</Link></li>
                  <li><Link href="/terms" className="hover:text-slate-900 transition">{t('legal.terms')}</Link></li>
                  <li><Link href="/cookies" className="hover:text-slate-900 transition">{t('legal.cookies')}</Link></li>
                  <li><Link href="/impressum" className="hover:text-slate-900 transition">{t('legal.impressum')}</Link></li>
                  <li><Link href="/delete-account" className="hover:text-slate-900 transition">{t('legal.deleteAccount')}</Link></li>
                </ul>
              </div>
            </div>
            <div className="border-t border-slate-200 mt-12 pt-8">
              <p className="text-center text-sm text-slate-600">© 2026 Leonety. {t('footer.rights')}</p>
            </div>
          </div>
        </footer>
  )
}
