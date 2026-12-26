// These modes describe the window, never the user's authentication status.
export const installedModes = '(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)'

export function isStandalone() {
  return typeof window !== 'undefined' && (
    window.matchMedia(installedModes).matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

// Older home-screen shortcuts can still launch the site root. Run before body paint.
export const legacyLaunchScript = `if(location.pathname==='/'&&!location.search&&!location.hash&&
  (navigator.standalone===true||window.matchMedia('${installedModes}').matches)){
    const guard=document.createElement('style')
    guard.textContent='body{visibility:hidden!important}'
    document.head.appendChild(guard)
    location.replace('/app')
  }`
