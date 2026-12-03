export type AddonRuntimeEnvironment = {
  NODE_ENV?: string
  VERCEL_ENV?: string
  LEONETY_DEPLOYMENT_ENV?: string
  LEONETY_KASSENBUCH_DE_NONPRODUCTION?: string
  NEXT_PUBLIC_SUPABASE_URL?: string
  LEONETY_STAGING_SUPABASE_URL?: string
}

function isLoopbackSupabaseUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? '')
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}

function matchesDeclaredStagingSupabase(environment: AddonRuntimeEnvironment) {
  try {
    const active = new URL(environment.NEXT_PUBLIC_SUPABASE_URL ?? '')
    const declared = new URL(environment.LEONETY_STAGING_SUPABASE_URL ?? '')
    return active.protocol === 'https:' && declared.protocol === 'https:' && active.origin === declared.origin
  } catch {
    return false
  }
}

export function isKassenbuchDeNonProductionEnabled(environment: AddonRuntimeEnvironment) {
  if (environment.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true') return false
  if (environment.VERCEL_ENV === 'production') return false

  if (environment.NODE_ENV === 'development') {
    return environment.LEONETY_DEPLOYMENT_ENV === 'local'
      && isLoopbackSupabaseUrl(environment.NEXT_PUBLIC_SUPABASE_URL)
  }

  return environment.NODE_ENV === 'production'
    && environment.VERCEL_ENV === 'preview'
    && environment.LEONETY_DEPLOYMENT_ENV === 'staging'
    && matchesDeclaredStagingSupabase(environment)
}

type AddonRuntimeDefinition = {
  id: string
  route: string | null
  status: 'planned' | 'available' | 'unavailable'
}

export function getRuntimeAddonRegistry<T extends AddonRuntimeDefinition>(
  environment: AddonRuntimeEnvironment,
  registry: readonly T[],
) {
  const allowNonProductionKassenbuch = isKassenbuchDeNonProductionEnabled(environment)

  return registry.map((addon) => addon.id === 'kassenbuch-de'
    && addon.status === 'planned'
    && allowNonProductionKassenbuch
    ? { ...addon, status: 'available' as const }
    : addon)
}

export function isAddonRuntimeAvailable(addon: AddonRuntimeDefinition, environment: AddonRuntimeEnvironment) {
  return (addon.status === 'available' || (addon.status === 'planned' && addon.id === 'kassenbuch-de' && isKassenbuchDeNonProductionEnabled(environment)))
    && addon.route !== null
}

export function isKassenbuchRouteAvailable(
  environment: AddonRuntimeEnvironment,
  registry: readonly AddonRuntimeDefinition[],
) {
  return registry.some((addon) => addon.id === 'kassenbuch-de' && isAddonRuntimeAvailable(addon, environment))
}
