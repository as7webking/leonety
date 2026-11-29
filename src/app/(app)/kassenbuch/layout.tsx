import { notFound } from 'next/navigation'
import { isKassenbuchRouteAvailable } from '@/lib/addons/runtime-availability'
import { builtInAddonRegistry } from '@/lib/addons/registry'

export default function CashBookAddonLayout({ children }: { children: React.ReactNode }) {
  if (!isKassenbuchRouteAvailable(process.env, builtInAddonRegistry)) notFound()
  return children
}
