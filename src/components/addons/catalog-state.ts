import type { BuiltInAddonDefinition, WorkspaceAddonActivationState } from '../../lib/addons/registry'

type CatalogActivation = WorkspaceAddonActivationState & { operational: boolean; canManage: boolean }

export function catalogState(addon: BuiltInAddonDefinition, activation?: CatalogActivation, full = false) {
  const enabled = Boolean(activation?.enabled)
  const available = Boolean(activation?.available)
  const planned = activation ? activation.lifecycle === 'planned' : addon.status === 'planned'
  const atLimit = available && !enabled && full && addon.countsTowardActivationLimit
  const selectionRequired = available && enabled && !activation?.operational
  const restricted = atLimit || selectionRequired || activation?.lifecycle === 'restricted-by-entitlement'
  const active = Boolean(enabled && available && activation?.canOpen && !restricted)
  const statusKey = !activation ? 'addons.status.unknown'
    : planned && enabled && !available ? 'addons.enabledButUnavailable'
    : !available ? (planned ? 'addons.status.planned' : 'addons.status.unavailable')
    : restricted ? 'addons.status.restricted'
    : active ? 'addons.catalog.filter.active'
    : enabled ? 'addons.status.enabled' : 'addons.catalog.filter.inactive'

  return {
    planned, enabled, active, statusKey, restricted,
    inactive: available && !enabled,
    showEnabled: enabled && ((!available && !planned) || restricted),
    reason: atLimit ? 'addons.activationLimitReached'
      : selectionRequired ? 'addons.entitlementSelection.restricted' : null,
    canActivate: Boolean(available && !enabled && !restricted && activation?.canManage && activation.canEnable),
    canDeactivate: Boolean(available && enabled && activation?.canManage),
  }
}
