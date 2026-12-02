export type CashBookIdempotencyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type CashBookIdempotencyMap = Map<string, { signature: string; key: string }>

function storageKey(scope: string) {
  return `leonety:cash-book:idempotency:${encodeURIComponent(scope)}`
}

function isOpaqueKey(value: string | null): value is string {
  return value !== null && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

export function getCashBookIdempotencyKey(
  scope: string,
  signature: string,
  requests: CashBookIdempotencyMap,
  getStorage: () => CashBookIdempotencyStorage | undefined,
  createKey: () => string,
) {
  const current = requests.get(scope)
  if (current?.signature === signature) return current.key

  if (!current) {
    try {
      const saved = getStorage()?.getItem(storageKey(scope)) ?? null
      if (isOpaqueKey(saved)) {
        requests.set(scope, { signature, key: saved })
        return saved
      }
    } catch {
      // Storage can be unavailable in private browsing; in-memory idempotency still works.
    }
  }

  const key = createKey()
  requests.set(scope, { signature, key })
  try {
    getStorage()?.setItem(storageKey(scope), key)
  } catch {
    // Keep the key in memory if browser storage is unavailable.
  }
  return key
}

export function clearCashBookIdempotencyKey(
  scope: string,
  requests: CashBookIdempotencyMap,
  getStorage: () => CashBookIdempotencyStorage | undefined,
) {
  requests.delete(scope)
  try {
    getStorage()?.removeItem(storageKey(scope))
  } catch {
    // The in-memory key is still cleared when browser storage is unavailable.
  }
}
