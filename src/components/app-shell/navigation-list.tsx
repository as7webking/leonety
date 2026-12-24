'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useAppNavigation } from './use-app-navigation'
import { useI18n } from '@/contexts/i18n-context'
import type { NavigationItem } from './navigation-items'

export function NavigationList({ onNavigate }: { onNavigate?: () => void }) {
  const { navigation, activeHref } = useAppNavigation()
  const { t } = useI18n()
  const groups = navigation.addonGroup ? [...navigation.groups, navigation.addonGroup] : navigation.groups
  const layout = groups.map(group => group.items.length).join(',')
  const activeLink = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    const link = activeLink.current
    const list = link?.closest('nav')
    if (!link || !list) return
    const reveal = () => {
      if (list.clientHeight) link.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    return () => observer.disconnect()
  }, [activeHref, layout])

  function renderLink({ href, labelKey, icon: Icon }: NavigationItem) {
    const active = activeHref === href
    return (
      <Link key={href} ref={active ? activeLink : undefined} href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
        className={`flex scroll-my-2 min-h-11 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors xl:min-h-8 [@media(pointer:coarse)]:min-h-11 ${
          active ? 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200'
            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
        }`}>
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{t(labelKey)}</span>
      </Link>
    )
  }

  return (
    <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 py-2 [@media(max-height:360px)]:min-h-24" aria-label={t('nav.mainAppNavigation')}>
      <div className="space-y-px">{navigation.primary.map(renderLink)}</div>
      {groups.map(group => (
        <section key={group.labelKey} className="mt-3 space-y-px" aria-label={t(group.labelKey)}>
          <p className="px-2.5 pb-1 text-xs font-semibold uppercase text-slate-500">{t(group.labelKey)}</p>
          {group.items.map(renderLink)}
        </section>
      ))}
    </nav>
  )
}
