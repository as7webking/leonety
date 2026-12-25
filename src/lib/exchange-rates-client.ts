export interface ExchangeRateResponse {
  from: string
  to: string
  rate: string
  fetchedAt: string
  rateDate: string
  provider: string
  requestedDate?: string
}

const rateCache = new Map<string, { response: ExchangeRateResponse; expiresAt: number }>()
const MAX_RATE_CACHE_ENTRIES = 256
export const rateRefreshMs = 15 * 60 * 1000
const pending = new Map<string, Promise<ExchangeRateResponse>>()

function cacheRate(key: string, response: ExchangeRateResponse) {
  const now = Date.now()
  for (const [cachedKey, entry] of rateCache) {
    if (entry.expiresAt + 86400000 <= now) rateCache.delete(cachedKey)
  }
  while (rateCache.size >= MAX_RATE_CACHE_ENTRIES) {
    const oldestKey = rateCache.keys().next().value
    if (oldestKey === undefined) break
    rateCache.delete(oldestKey)
  }
  rateCache.set(key, { response, expiresAt: now + rateRefreshMs })
}

export async function fetchLatestExchangeRate(from: string, to: string) {
  const cacheKey = `${from.toUpperCase()}:${to.toUpperCase()}`
  const cached = rateCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.response
  const active = pending.get(cacheKey)
  if (active) return active
  const request = loadLatest(from, to, cacheKey).finally(() => pending.delete(cacheKey))
  pending.set(cacheKey, request)
  return request
}

async function loadLatest(from: string, to: string, cacheKey: string) {
  const response = await fetch(`/api/exchange-rates?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
    method: 'GET',
    cache: 'no-store',
  })

  if (!response.ok) {
    throw new Error('FX_RATE_UNAVAILABLE')
  }

  const data = await response.json() as ExchangeRateResponse
  if (data.from !== from.toUpperCase() || data.to !== to.toUpperCase() || data.requestedDate
    || !Number.isFinite(Number(data.rate)) || Number(data.rate) <= 0
    || !Number.isFinite(Date.parse(data.fetchedAt)) || !data.provider
    || !/^\d{4}-\d{2}-\d{2}$/.test(data.rateDate)
    || !Number.isFinite(Date.parse(data.rateDate))
    || new Date(data.rateDate).toISOString().slice(0, 10) !== data.rateDate) throw new Error('FX_RATE_UNAVAILABLE')
  cacheRate(cacheKey, data)
  return data
}

// Only display callers may fall back to an expired quote. Never return it to snapshot writers.
export async function fetchIndicativeRate(from: string, to: string) {
  const key = from.toUpperCase() + ':' + to.toUpperCase()
  const cached = rateCache.get(key)
  try {
    const quote = await fetchLatestExchangeRate(from, to)
    return { quote, stale: false }
  } catch {
    if (cached && Date.now() - Date.parse(cached.response.fetchedAt) < 86400000) {
      return { quote: cached.response, stale: true }
    }
    return null
  }
}

export async function fetchHistoricalExchangeRate(from: string, to: string, date: string) {
  const cacheKey = `${from.toUpperCase()}:${to.toUpperCase()}:${date}`
  const cached = rateCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.response

  const params = new URLSearchParams({ from, to, date })
  const response = await fetch(`/api/exchange-rates?${params.toString()}`, {
    method: 'GET',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('FX_RATE_UNAVAILABLE')

  const data = await response.json() as ExchangeRateResponse
  if (data.from.toUpperCase() !== from.toUpperCase()
    || data.to.toUpperCase() !== to.toUpperCase()
    || data.requestedDate !== date
    || !data.rate || !Number.isFinite(Number(data.rate)) || Number(data.rate) <= 0
    || !data.fetchedAt || !data.rateDate || data.rateDate > date || !data.provider) {
    throw new Error('FX_RATE_UNAVAILABLE')
  }
  cacheRate(cacheKey, data)
  return data
}
