import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Native TypeScript runner requires extension.
import { hasRecentStepUp } from './account-step-up.ts'

test('requires recent verified MFA for accounts with a verified factor', () => {
  const claims = { sub: 'user', aal: 'aal1', amr: [{ method: 'password', timestamp: 990 }] }
  assert.equal(hasRecentStepUp(claims, 'user', false, 1000), true)
  assert.equal(hasRecentStepUp(claims, 'user', true, 1000), false)
  assert.equal(hasRecentStepUp({ ...claims, aal: 'aal2', amr: [{ method: 'totp', timestamp: 990 }] }, 'user', true, 1000), true)
  assert.equal(hasRecentStepUp({ ...claims, aal: 'aal2' }, 'user', true, 1000), false)
})

test('rejects stale, future and mismatched authentication', () => {
  for (const timestamp of [0, 1001]) {
    assert.equal(hasRecentStepUp({ sub: 'user', amr: [{ method: 'oauth', timestamp }] }, 'user', false, 1000), false)
  }
  assert.equal(hasRecentStepUp({ sub: 'other', amr: [{ method: 'oauth', timestamp: 990 }] }, 'user', false, 1000), false)
})
