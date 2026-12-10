import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migrationPath = '../../supabase/migrations/20261201135000.sql'
const migration = readFileSync(new URL(migrationPath, import.meta.url), 'utf8')
const nextMigration = readFileSync(new URL('../../supabase/migrations/20261201140000.sql', import.meta.url), 'utf8')

test('read helper is introduced before the first policies that depend on it', () => {
  assert.match(migration, /cash_book_can_read_v1/)
  assert.match(nextMigration, /using \(public\.cash_book_can_read_v1\(company_id\)\)/)
  assert.match(migration, /^--[\s\S]*before 20261201140000\.sql/)
})

test('read helper matches verified owner and installed-addon scope while preserving disabled history', () => {
  assert.match(migration, /returns boolean[\s\S]*?language sql[\s\S]*?stable[\s\S]*?security definer[\s\S]*?set search_path = ''/i)
  assert.match(migration, /c\.owner_id = auth\.uid\(\)/)
  assert.match(migration, /a\.addon_id = 'kassenbuch-de'/)
  assert.doesNotMatch(migration, /a\.enabled\s*=\s*true/i)
  assert.match(migration, /grant execute on function public\.cash_book_can_read_v1\(uuid\) to authenticated/i)
  assert.match(migration, /revoke all on function public\.cash_book_can_read_v1\(uuid\) from public, anon/i)
})

test('migration is narrowly additive and stops on incompatible existing helper metadata', () => {
  assert.match(migration, /Existing cash_book_can_read_v1 differs from the verified read-only contract/)
  assert.doesNotMatch(migration, /create\s+table|alter\s+table|insert\s+into|update\s+public\.|delete\s+from/i)
})
