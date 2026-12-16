import { notFound } from 'next/navigation'
import { builtInAddonRegistry } from '@/lib/addons/registry'
import { AddonDetails } from '@/components/addons/addon-details'

export default async function AddonDetailsPage({ params }: { params: Promise<{ addonId: string }> }) {
  const { addonId } = await params
  const addon = builtInAddonRegistry.find((entry) => entry.id === addonId)
  if (!addon) notFound()
  return <AddonDetails addon={addon} />
}
