import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
// @ts-expect-error Native TypeScript test runner requires an explicit extension.
import { securityEvents, securityMessage } from './account-security-notifications.ts'

test('security messages cover every event in every supported locale', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    for (const event of securityEvents) {
      const message = securityMessage(event, locale)
      assert.ok(message.heading && message.title && message.advice)
    }
  }
  assert.deepEqual(securityMessage('password_changed', 'unknown'), securityMessage('password_changed', 'en'))
})

test('queue is private and claims use row locking and bounded retries', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261222130000.sql', import.meta.url), 'utf8')
  assert.match(sql, /enable row level security/i)
  assert.match(sql, /revoke all on public.account_security_notifications from public, anon, authenticated/i)
  assert.match(sql, /for update skip locked/i)
  assert.match(sql, /attempts < 5/)
  assert.doesNotMatch(sql, /review_note|encrypted_password\s*,\s*locale/i)
})
