import { useSyncExternalStore } from 'react'
import { installedModes, isStandalone } from '@/lib/pwa-display'

function subscribe(notify: () => void) {
  const media = window.matchMedia(installedModes)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

export function useStandalone() {
  return useSyncExternalStore(subscribe, isStandalone, () => false)
}
