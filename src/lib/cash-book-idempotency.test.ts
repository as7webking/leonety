import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { clearCashBookIdempotencyKey, getCashBookIdempotencyKey } from './cash-book-idempotency.ts'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
}

test('retry after an uncertain response reuses the opaque key across a page reload', () => {
  const storage = memoryStorage()
  const firstPage = new Map<string, { signature: string; key: string }>()
  const firstKey = getCashBookIdempotencyKey('entry:workspace:register', '{amount:250}', firstPage, () => storage, () => '01000000-0000-4000-8000-000000000001')

  const reloadedPage = new Map<string, { signature: string; key: string }>()
  const retryKey = getCashBookIdempotencyKey('entry:workspace:register', '{amount:250}', reloadedPage, () => storage, () => '02000000-0000-4000-8000-000000000002')
  assert.equal(retryKey, firstKey)
  assert.deepEqual([...storage.values.values()], [firstKey])
  assert.equal([...storage.values.values()].some((value) => value.includes('250')), false)
})

test('changed data in the same page receives a new key and server conflict cleanup permits a fresh retry', () => {
  const storage = memoryStorage()
  const requests = new Map<string, { signature: string; key: string }>()
  const keys = ['10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003']
  let sequence = 0
  const createKey = () => keys[sequence++]!
  const firstKey = getCashBookIdempotencyKey('entry:workspace:register', 'first', requests, () => storage, createKey)
  const changedKey = getCashBookIdempotencyKey('entry:workspace:register', 'changed', requests, () => storage, createKey)
  assert.notEqual(changedKey, firstKey)

  clearCashBookIdempotencyKey('entry:workspace:register', requests, () => storage)
  assert.equal(storage.values.size, 0)
  assert.notEqual(getCashBookIdempotencyKey('entry:workspace:register', 'changed', requests, () => storage, createKey), changedKey)
})

test('storage failures fall back to in-memory retry keys', () => {
  const requests = new Map<string, { signature: string; key: string }>()
  const storageFailure = () => { throw new Error('storage unavailable') }
  let sequence = 0
  const createKey = () => `00000000-0000-4000-8000-00000000000${++sequence}`
  const key = getCashBookIdempotencyKey('entry:workspace:register', 'same', requests, storageFailure, createKey)
  assert.equal(getCashBookIdempotencyKey('entry:workspace:register', 'same', requests, storageFailure, createKey), key)
})
