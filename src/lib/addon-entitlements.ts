export type AddonActivationIdentity = {
  workspaceId: string
  addonId: string
}

export function getAddonActivationKey(activation: AddonActivationIdentity) {
  return `${activation.workspaceId}:${activation.addonId}`
}

export function resolveOperationalAddonKeys<T extends AddonActivationIdentity>(
  activeAddons: readonly T[],
  activationLimit: number | null,
  selectedKeys: readonly string[],
) {
  const activeKeys = new Set(activeAddons.map(getAddonActivationKey))
  if (activationLimit === null || activeKeys.size <= activationLimit) return activeKeys

  const selected = new Set(selectedKeys.filter((key) => activeKeys.has(key)))
  if (selected.size > activationLimit) return new Set<string>()
  return selected
}

export function needsAddonEntitlementSelection(activeCount: number, activationLimit: number | null) {
  return activationLimit !== null && activeCount > activationLimit
}
