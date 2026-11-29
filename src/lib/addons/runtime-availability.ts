export type AddonRuntimeEnvironment = {
  NODE_ENV?: string
  VERCEL_ENV?: string
  LEONETY_DEPLOYMENT_ENV?: string
  LEONETY_KASSENBUCH_DE_NONPRODUCTION?: string
}

export function isKassenbuchDeNonProductionEnabled(environment: AddonRuntimeEnvironment) {
  if (environment.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true') return false
  if (environment.VERCEL_ENV === 'production') return false

  return environment.NODE_ENV === 'development'
    || (environment.NODE_ENV === 'production'
      && environment.VERCEL_ENV === 'preview'
      && environment.LEONETY_DEPLOYMENT_ENV === 'staging')
}

type AddonRuntimeDefinition = {
  id: string
  route: string | null
  status: 'planned' | 'available'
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
  return (addon.status === 'available' || (addon.id === 'kassenbuch-de' && isKassenbuchDeNonProductionEnabled(environment)))
    && addon.route !== null
}

export function isKassenbuchRouteAvailable(
  environment: AddonRuntimeEnvironment,
  registry: readonly AddonRuntimeDefinition[],
) {
  return registry.some((addon) => addon.id === 'kassenbuch-de' && isAddonRuntimeAvailable(addon, environment))
}
