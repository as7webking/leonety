import test from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { fetchIndicativeRate, fetchLatestExchangeRate, rateRefreshMs } from './exchange-rates-client.ts'

test('weekend and holiday quotes keep the provider day and retrieval instant, with display-only stale fallback', async t => {
  const quote = { from: 'AZN', to: 'EUR', rate: '0.5', provider: 'fixture',
    rateDate: '2026-12-24', fetchedAt: '2026-12-27T09:00:00Z' }
  let now = Date.parse(quote.fetchedAt)
  t.mock.method(Date, 'now', () => now)
  let offline = false
  const fetcher = t.mock.method(globalThis, 'fetch', async () => offline
    ? new Response(null, { status: 503 }) : Response.json(quote))
  const results = await Promise.all(Array.from({ length: 20 }, () => fetchIndicativeRate('AZN', 'EUR')))
  assert.equal(fetcher.mock.callCount(), 1)
  assert.deepEqual(results[0], { quote, stale: false })
  offline = true
  now += rateRefreshMs - 1
  assert.deepEqual(await fetchIndicativeRate('AZN', 'EUR'), results[0])
  assert.equal(fetcher.mock.callCount(), 1)
  now += 1
  assert.deepEqual(await fetchIndicativeRate('AZN', 'EUR'), { quote, stale: true })
  await assert.rejects(fetchLatestExchangeRate('AZN', 'EUR'))
  assert.equal(await fetchIndicativeRate('EUR', 'AZN'), null)
  now += 86400000
  assert.equal(await fetchIndicativeRate('AZN', 'EUR'), null)
})

test('wrong pair and malformed quote metadata cannot enter the latest cache', async t => {
  const valid = { from: 'EUR', to: 'AZN', rate: '2', rateDate: '2026-01-02',
    fetchedAt: '2026-01-02T14:00:00Z', provider: 'fixture' }
  let payload = valid
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload))
  for (const invalid of [{ from: 'USD' }, { rateDate: '2026-02-30' }, { fetchedAt: '' }, { rate: '0' }]) {
    payload = { ...valid, ...invalid }
    assert.equal(await fetchIndicativeRate('EUR', 'AZN'), null)
  }
  payload = valid
  assert.deepEqual(await fetchIndicativeRate('EUR', 'AZN'), { quote: valid, stale: false })
})
