export type AddonActivationIdentity = {
  workspaceId: string
  addonId: string
}

type ActivationLimitAddon = {
  id: string
  status: string
  route: string | null
  countsTowardActivationLimit: boolean
}

export function getEligibleStandardAddonIds(addons: readonly ActivationLimitAddon[]) {
  return addons
    .filter((addon) => addon.status === 'available' && addon.route !== null && addon.countsTowardActivationLimit)
    .map((addon) => addon.id)
}

export function getAddonActivationKey(activation: AddonActivationIdentity) {
  return `${activation.workspaceId}:${activation.addonId}`
}

// Only counted activations participate in the owner's downgrade selection.
export function passesAddonSlotSelection(
  activation: AddonActivationIdentity,
  standardAddonIds: readonly string[],
  selectedKeys: ReadonlySet<string>,
) {
  return !standardAddonIds.includes(activation.addonId) || selectedKeys.has(getAddonActivationKey(activation))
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

export function countActiveStandardAddons<T extends AddonActivationIdentity & { enabled: boolean }>(
  activations: readonly T[],
  standardAddonIds: readonly string[],
) {
  const eligible = new Set(standardAddonIds)
  return new Set(activations
    .filter((activation) => activation.enabled && eligible.has(activation.addonId))
    .map(getAddonActivationKey)).size
}
