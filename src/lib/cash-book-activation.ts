export type CashBookActivationState = { enabled: boolean } | null

export type CashBookActivationError = {
  error: 'addon_not_installed' | 'addon_disabled'
  status: 404 | 403
}

export function getCashBookActivationError(
  activation: CashBookActivationState,
  requireActivationRecord: boolean,
  requireEnabled: boolean,
): CashBookActivationError | null {
  if (requireActivationRecord && !activation) return { error: 'addon_not_installed', status: 404 }
  if (requireEnabled && activation?.enabled !== true) return { error: 'addon_disabled', status: 403 }
  return null
}
