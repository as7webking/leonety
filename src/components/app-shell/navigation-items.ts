import {
  BarChart3,
  Bell,
  Boxes,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Clock3,
  FileText,
  FileSignature,
  Landmark,
  Mail,
  MapPin,
  Package,
  ReceiptText,
  Repeat2,
  Timer,
  UserRoundCog,
  Users,
  WalletCards,
  Settings,
} from 'lucide-react'
import type { AppMode } from '@/lib/app-mode'
import type { BuiltInAddonDefinition } from '../../lib/addons/registry'

export type NavigationItem = {
  href: string
  labelKey: string
  icon: React.ComponentType<{ className?: string }>
  desktopOnly?: boolean
  modes?: readonly AppMode[]
}

export type NavigationGroup = {
  labelKey: string
  items: NavigationItem[]
}

export const primaryNavigation: NavigationItem[] = [
  { href: '/app/dashboard', labelKey: 'nav.dashboard', icon: BarChart3 },
  { href: '/app/time', labelKey: 'nav.time', icon: Clock3 },
]

export const navigationGroups: NavigationGroup[] = [
  {
    labelKey: 'nav.finance',
    items: [
      { href: '/app/transactions', labelKey: 'nav.allTransactions', icon: Repeat2 },
      { href: '/app/income', labelKey: 'nav.income', icon: WalletCards },
      { href: '/app/expenses', labelKey: 'nav.expenses', icon: ReceiptText },
    ],
  },
  {
    labelKey: 'nav.crm',
    items: [
      { href: '/app/clients', labelKey: 'nav.clients', icon: Users, modes: ['business'] },
      { href: '/app/invoices', labelKey: 'nav.invoices', icon: FileText, modes: ['business'] },
      { href: '/app/contracts', labelKey: 'nav.contracts', icon: FileSignature, modes: ['business'] },
    ],
  },
  {
    labelKey: 'nav.operations',
    items: [
      { href: '/app/products', labelKey: 'nav.products', icon: Package, modes: ['business'] },
      { href: '/app/inventory', labelKey: 'nav.inventory', icon: Landmark, modes: ['business'] },
      { href: '/app/stock-movements', labelKey: 'nav.stockMovements', icon: Timer, modes: ['business'] },
      { href: '/app/employees', labelKey: 'nav.employees', icon: UserRoundCog, desktopOnly: true, modes: ['business'] },
      { href: '/app/shifts', labelKey: 'nav.shifts', icon: CalendarDays, desktopOnly: true, modes: ['business'] },
      { href: '/app/locations', labelKey: 'nav.locations', icon: MapPin, desktopOnly: true, modes: ['business'] },
    ],
  },
  {
    labelKey: 'nav.workspace',
    items: [
      { href: '/app/workspaces', labelKey: 'nav.workspaces', icon: Building2 },
      { href: '/app/settings/integrations', labelKey: 'nav.storeIntegrations', icon: BriefcaseBusiness, modes: ['business'] },
      { href: '/app/notifications', labelKey: 'nav.notifications', icon: Bell },
      { href: '/app/mail', labelKey: 'nav.mail', icon: Mail },
      { href: '/app/settings', labelKey: 'nav.settings', icon: Settings },
      { href: '/app/addons', labelKey: 'nav.addons', icon: Boxes },
    ],
  },
]

export const flatNavigationItems = [
  ...primaryNavigation,
  ...navigationGroups.flatMap((group) => group.items),
]

export function getEnabledAddonNavigationItems(
  enabledAddonIds: readonly string[],
  registry: readonly BuiltInAddonDefinition[],
  runtimeAvailableAddonIds: readonly string[] = [],
): NavigationItem[] {
  const enabled = new Set(enabledAddonIds)
  const runtimeAvailable = new Set(runtimeAvailableAddonIds)
  const addonIcons = { boxes: Boxes } as const
  return registry.flatMap((addon) => {
    const available = addon.status === 'available' || (addon.status === 'planned' && runtimeAvailable.has(addon.id))
    if (!available || !addon.route || !addon.navigation || !enabled.has(addon.id)) return []
    return [{ href: addon.route, labelKey: addon.titleKey, icon: addonIcons[addon.navigation.icon] }]
  })
}

function isVisibleInMode(item: NavigationItem, mode: AppMode) {
  return !item.modes || item.modes.includes(mode)
}

export function getNavigationForMode(
  mode: AppMode,
  enabledAddonItems: readonly NavigationItem[] = [],
) {
  return {
    primary: primaryNavigation.filter((item) => isVisibleInMode(item, mode)),
    groups: navigationGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => isVisibleInMode(item, mode)),
      }))
      .filter((group) => group.items.length > 0),
    addonGroup: enabledAddonItems.length > 0 ? { labelKey: 'addons.section', items: [...enabledAddonItems] } : null,
  }
}

export function isNavigationItemActive(pathname: string, href: string) {
  return getActiveNavigationHref(pathname) === normalizeNavigationPath(href)
}

export function getActiveNavigationHref(pathname: string, items: NavigationItem[] = flatNavigationItems) {
  const normalizedPathname = normalizeNavigationPath(pathname)
  const match = items
    .map((item, index) => ({ href: normalizeNavigationPath(item.href), index }))
    .filter(({ href }) => normalizedPathname === href || normalizedPathname.startsWith(`${href}/`))
    .sort((left, right) => right.href.length - left.href.length || left.index - right.index)[0]

  return match?.href
}

function normalizeNavigationPath(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}
