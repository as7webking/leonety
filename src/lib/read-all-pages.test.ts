import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { readAllPages } from './read-all-pages.ts'

test('reads every page in order instead of silently truncating after the backend row limit', async () => {
  const source = Array.from({ length: 1_237 }, (_, index) => index)
  const ranges: [number, number][] = []
  const result = await readAllPages(async (from, to) => {
    ranges.push([from, to])
    return { data: source.slice(from, to + 1), error: null }
  }, 500)

  assert.deepEqual(result, { data: source, error: null })
  assert.deepEqual(ranges, [[0, 499], [500, 999], [1000, 1499]])
})

test('stops and returns the first page read error without presenting partial rows as complete', async () => {
  let calls = 0
  const result = await readAllPages(async () => {
    calls += 1
    return calls === 1
      ? { data: [1, 2], error: null }
      : { data: null, error: { code: 'read_failed' } }
  }, 2)

  assert.deepEqual(result, { data: null, error: { code: 'read_failed' } })
  assert.equal(calls, 2)
})
