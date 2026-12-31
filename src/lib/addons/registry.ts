export const addonIds = ['kassenbuch-de'] as const

export type BuiltInAddonId = typeof addonIds[number]
export type BuiltInAddonCategory = 'finance' | 'operations' | 'productivity'
export type BuiltInAddonPermission = 'workspace:owner'
export type BuiltInAddonLifecycle =
  | 'available'
  | 'activated'
  | 'deactivated'
  | 'planned'
  | 'unavailable'
  | 'restricted-by-entitlement'

export type BuiltInAddonDefinition = {
  id: BuiltInAddonId
  version: string
  author: string
  category: BuiltInAddonCategory
  titleKey: string
  descriptionKey: string
  details: {
    descriptionKey: string
    featureKeys: readonly string[]
    activationKey: string
    deactivationKey: string
    retentionKey: string
  }
  defaultEnabled: false
  route: string | null
  navigation: { section: 'addons'; icon: 'boxes' } | null
  requiredPermissions: readonly BuiltInAddonPermission[]
  requiredEntitlements: readonly string[]
  countsTowardActivationLimit: boolean
  dependencies: readonly BuiltInAddonId[]
  documentationReference: string | null
  changelogReference: string | null
  status: 'planned' | 'available' | 'unavailable'
}

export const builtInAddonRegistry: readonly BuiltInAddonDefinition[] = [
  {
    id: 'kassenbuch-de',
    version: '1.0.0',
    author: 'Leonety',
    category: 'finance',
    titleKey: 'addons.kassenbuchDe.title',
    descriptionKey: 'addons.kassenbuchDe.description',
    details: {
      descriptionKey: 'addons.kassenbuchDe.details.description',
      featureKeys: [
        'addons.kassenbuchDe.features.setup',
        'addons.kassenbuchDe.features.registers',
        'addons.kassenbuchDe.features.postings',
        'addons.kassenbuchDe.features.corrections',
        'addons.kassenbuchDe.features.reconciliation',
        'addons.kassenbuchDe.features.closures',
        'addons.kassenbuchDe.features.receipts',
        'addons.kassenbuchDe.features.reports',
        'addons.kassenbuchDe.features.settings',
      ],
      activationKey: 'addons.kassenbuchDe.activation',
      deactivationKey: 'addons.kassenbuchDe.deactivation',
      retentionKey: 'addons.kassenbuchDe.retention',
    },
    defaultEnabled: false,
    route: '/kassenbuch',
    navigation: { section: 'addons', icon: 'boxes' },
    requiredPermissions: ['workspace:owner'],
    requiredEntitlements: [],
    countsTowardActivationLimit: true,
    dependencies: [],
    documentationReference: '/docs/kassenbuch-de',
    changelogReference: null,
    status: 'available',
  },
]

export type WorkspaceAddonActivation = {
  workspaceId: string
  addonId: string
  enabled: boolean
}

export type WorkspaceAddonAccess = {
  workspaceId: string
  entitledAddonIds: readonly string[]
}

export type WorkspaceAddonCapabilities = {
  available: boolean
  canEnable: boolean
  canOpen: boolean
  lifecycle: BuiltInAddonLifecycle
}

export function hasRequiredAddonPermissions(
  addon: BuiltInAddonDefinition,
  grantedPermissions: readonly BuiltInAddonPermission[],
) {
  return addon.requiredPermissions.every((permission) => grantedPermissions.includes(permission))
}

export type WorkspaceAddonActivationState = WorkspaceAddonCapabilities & {
  addonId: BuiltInAddonId
  enabled: boolean
}

export type WorkspaceAddonNavigationState = Pick<WorkspaceAddonActivationState, 'addonId' | 'enabled' | 'available' | 'canOpen'> & {
  operational: boolean
}

export function resolveOperationalAddonIds(activations: readonly WorkspaceAddonNavigationState[]) {
  return activations
    .filter((activation) => activation.enabled && activation.available && activation.canOpen && activation.operational)
    .map((activation) => activation.addonId)
}

export function getWorkspaceAddonCapabilities(
  addon: BuiltInAddonDefinition,
  enabled: boolean,
  entitledAddonIds: readonly string[] = [],
  hasActivationRecord = enabled,
): WorkspaceAddonCapabilities {
  const available = addon.status === 'available' && addon.route !== null
  const entitled = addon.requiredEntitlements.every((entitlement) => entitledAddonIds.includes(entitlement))
  const lifecycle: BuiltInAddonLifecycle = addon.status === 'planned'
    ? 'planned'
    : addon.status === 'unavailable' || addon.route === null
      ? 'unavailable'
      : !entitled
        ? 'restricted-by-entitlement'
        : enabled
          ? 'activated'
          : hasActivationRecord ? 'deactivated' : 'available'

  return {
    available,
    canEnable: available && entitled,
    canOpen: enabled && available && entitled,
    lifecycle,
  }
}

export function canChangeWorkspaceAddonActivation(
  addon: BuiltInAddonDefinition,
  requestedEnabled: boolean,
  entitledAddonIds: readonly string[] = [],
) {
  return !requestedEnabled || getWorkspaceAddonCapabilities(addon, false, entitledAddonIds).canEnable
}

export function resolveWorkspaceAddonActivationStates(
  rows: readonly { addon_id: string; enabled: boolean }[],
  registry: readonly BuiltInAddonDefinition[] = builtInAddonRegistry,
  entitledAddonIds: readonly string[] = [],
): WorkspaceAddonActivationState[] {
  const stored = new Map(rows.map((row) => [row.addon_id, row.enabled]))
  return registry.map((addon) => {
    const enabled = stored.get(addon.id) === true
    return {
      addonId: addon.id,
      enabled,
      ...getWorkspaceAddonCapabilities(addon, enabled, entitledAddonIds, stored.has(addon.id)),
    }
  })
}

/**
 * Resolves already-authorized activation data. Callers must load activations only
 * after authenticating the user and verifying access to the requested workspace.
 */
export function resolveEnabledWorkspaceAddons(
  access: WorkspaceAddonAccess,
  activations: readonly WorkspaceAddonActivation[],
  registry: readonly BuiltInAddonDefinition[] = builtInAddonRegistry,
): BuiltInAddonDefinition[] {
  const enabledIds = new Set(
    activations
      .filter((activation) => activation.workspaceId === access.workspaceId && activation.enabled)
      .map((activation) => activation.addonId),
  )
  const entitledIds = new Set(access.entitledAddonIds)

  return registry.filter((addon) =>
    enabledIds.has(addon.id)
    && getWorkspaceAddonCapabilities(addon, true, [...entitledIds]).canOpen,
  )
}
