import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const migration = readFileSync(new URL('../../supabase/migrations/20261207120000.sql', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/api/kassenbuch/transfers/route.ts', import.meta.url), 'utf8')
const readApi = readFileSync(new URL('../app/api/kassenbuch/route.ts', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
const translations = readFileSync(new URL('./cash-book-transfer-i18n.ts', import.meta.url), 'utf8')

test('transfer migration uses linked append-only history and idempotent transfer identity', () => {
  assert.match(migration, /create table public\.cash_book_transfers/)
  assert.match(migration, /unique \(company_id, idempotency_key\)/)
  assert.match(migration, /outgoing_entry_id uuid not null/)
  assert.match(migration, /incoming_entry_id uuid not null/)
  assert.match(migration, /reversal_of_transfer_id uuid/)
  assert.match(migration, /cash_book_transfers_one_reversal_per_transfer/)
  assert.match(migration, /cash_book_transfers_append_only/)
  assert.match(migration, /Cash transfer history is append-only/)
})

test('transfer migration accepts equivalent workspace identity constraints regardless of their names', () => {
  assert.match(migration, /contype='u'[\s\S]*?pg_catalog\.pg_get_constraintdef\(oid, true\) = 'UNIQUE \(company_id, register_id, id\)'/)
  assert.match(migration, /contype='u'[\s\S]*?pg_catalog\.pg_get_constraintdef\(oid, true\) = 'UNIQUE \(company_id, id\)'/)
  assert.doesNotMatch(migration, /conname='cash_book_entries_identity_key'/)
})

test('transfer RPC scopes access, serializes both registers, requires same currency and confirmed openings', () => {
  const rpc = migration.slice(migration.indexOf('create function public.cash_book_transfer_between_registers_v1'))
  assert.match(rpc, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(rpc, /order by r\.id for update/)
  assert.match(rpc, /source_register\.currency <> destination_register\.currency/)
  assert.match(rpc, /p_source_register_id = p_destination_register_id/)
  assert.match(rpc, /both registers require a confirmed opening balance/i)
  assert.match(rpc, /min\(e\.entry_date\) into source_opening_date/)
  assert.doesNotMatch(rpc, /source_register\.opening_date|destination_register\.opening_date/)
  assert.match(rpc, /cash_book_assert_nonnegative\(p_company_id, p_source_register_id\)/)
  assert.match(rpc, /cash_book_assert_nonnegative\(p_company_id, p_destination_register_id\)/)
  assert.match(rpc, /transfer date is outside an open register period/i)
})

test('both ledger legs and transfer identity are inserted in one database RPC transaction', () => {
  const rpc = migration.slice(migration.indexOf('create function public.cash_book_transfer_between_registers_v1'))
  assert.ok(rpc.indexOf('insert into public.cash_book_transfers') < rpc.indexOf('insert into public.cash_book_entries'))
  assert.equal((rpc.match(/insert into public\.cash_book_entries/g) ?? []).length, 2)
  assert.match(rpc, /opening_confirmed, transfer_id/)
  assert.match(rpc, /outgoing_id/)
  assert.match(rpc, /incoming_id/)
  assert.match(rpc, /return transfer_id/)
  assert.match(migration, /references public\.cash_book_entries\(company_id, register_id, id\)[\s\S]*?deferrable initially deferred/)
})

test('transfer reversal swaps endpoints, preserves original transfer, and requires a reason', () => {
  const rpc = migration.slice(migration.indexOf('create function public.cash_book_transfer_between_registers_v1'))
  assert.match(rpc, /original\.source_register_id <> p_destination_register_id/)
  assert.match(rpc, /original\.destination_register_id <> p_source_register_id/)
  assert.match(rpc, /coalesce\(p_correction_reason, ''\)/)
  assert.match(rpc, /reversal_of_transfer_id is not null/)
  assert.match(rpc, /where t\.company_id = p_company_id and t\.reversal_of_transfer_id = original\.id/)
})

test('transfer rows are read-only to authenticated clients and workspace-scoped by RLS', () => {
  assert.match(migration, /alter table public\.cash_book_transfers enable row level security/)
  assert.match(migration, /cash_book_can_read_v1\(company_id\)/)
  assert.match(migration, /revoke all on table public\.cash_book_transfers from public, anon, authenticated, service_role/)
  assert.match(migration, /grant execute on function public\.cash_book_transfer_between_registers_v1[\s\S]*?to authenticated/)
  assert.match(migration, /revoke all on function public\.cash_book_transfer_between_registers_v1[\s\S]*?from public, anon, authenticated/)
})

test('transfer API validates input and uses only the authorized server RPC', () => {
  assert.match(api, /sourceRegisterId: z\.string\(\)\.uuid\(\)/)
  assert.match(api, /destinationRegisterId: z\.string\(\)\.uuid\(\)/)
  assert.match(api, /receiptReference: z\.string\(\)\.trim\(\)\.min\(1\)/)
  assert.match(api, /sourceRegisterId === value\.destinationRegisterId/)
  assert.match(api, /getCashBookRequestContext\(input\.workspaceId, true, true\)/)
  assert.match(api, /cash_book_transfer_between_registers_v1/)
  assert.doesNotMatch(api, /from\(['"]cash_book_entries['"]\)\s*\.insert/)
})

test('transfer history is workspace/register scoped and remains readable when migration is absent', () => {
  assert.match(readApi, /\.eq\('company_id', parsed\.data\.workspaceId\)/)
  assert.match(readApi, /source_register_id\.eq\.\$\{parsed\.data\.registerId\},destination_register_id\.eq/)
  assert.match(readApi, /transfersAvailable = false/)
  assert.match(readApi, /entryResult\.error\?\.code === '42703'.*transfer_id/)
  assert.match(readApi, /transferClosureColumnsMissing/)
  assert.match(page, /cashBook\.transferMigrationRequired/)
})

test('all seven locales provide transfer, reversal and no-conversion messaging', () => {
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr']) {
    const block = translations.split(`  ${locale}: {`)[1]?.split('\n  },')[0] ?? ''
    for (const key of [
      'transferTitle', 'transferSource', 'transferDestination', 'transferDate', 'transferAmount',
      'transferDescription', 'transferReceiptReference', 'postTransfer', 'transferHistory',
      'transferId', 'reverseTransfer', 'transferNoRegisters', 'transferMigrationRequired', 'transferCurrencyMismatch',
      'periodTransferIn', 'periodTransferOut', 'csvTransferIn', 'csvTransferOut',
    ]) assert.ok(block.includes(`cashBook.${key}`), `${locale} missing cashBook.${key}`)
  }
})
