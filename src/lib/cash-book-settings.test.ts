import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookSettingsDictionaries } from './cash-book-settings-i18n.ts'
// @ts-expect-error Node's native TypeScript runner requires the explicit extension.
import { cashBookSettingsFromRow, defaultCashBookSettings, formatCashBookReceiptNumberExample, getCashBookDefaultPeriodRange, getCashBookFiscalYearStart } from './cash-book-settings.ts'

test('workspace settings defaults are conservative and do not invent a default register', () => {
  assert.equal(defaultCashBookSettings.defaultRegisterId, null)
  assert.equal(defaultCashBookSettings.defaultReportingPeriod, 'current_month')
  assert.equal(defaultCashBookSettings.persisted, false)
})

test('period preferences respect previous-month boundaries and configured fiscal-year start', () => {
  assert.deepEqual(getCashBookDefaultPeriodRange('previous_month', '2026-03-08', null), {
    start: '2026-02-01', end: '2026-02-28',
  })
  assert.deepEqual(getCashBookDefaultPeriodRange('current_year', '2026-03-08', null, 4), {
    start: '2025-04-01', end: '2026-03-08',
  })
  assert.equal(getCashBookFiscalYearStart('2026-10-15', 4), '2026-04-01')
  assert.equal(getCashBookFiscalYearStart('2026-02-15', 4), '2025-04-01')
})

test('all-dates preference starts at the register opening and receipt preference is formatting-only', () => {
  assert.deepEqual(getCashBookDefaultPeriodRange('all_dates', '2026-03-08', '2024-07-12'), {
    start: '2024-07-12', end: '2026-03-08',
  })
  assert.equal(formatCashBookReceiptNumberExample('KB', 2026, 6), 'KB-2026-000001')
  assert.throws(() => formatCashBookReceiptNumberExample('bad prefix', 2026, 6), /invalid_receipt_format/)
})

test('settings row parsing applies safe defaults to unknown persisted enum values', () => {
  const parsed = cashBookSettingsFromRow({ default_reporting_period: 'unexpected', csv_format: 'unknown', fiscal_year_start_month: 7 })
  assert.equal(parsed.defaultReportingPeriod, 'current_month')
  assert.equal(parsed.csvFormat, 'standard')
  assert.equal(parsed.fiscalYearStartMonth, 7)
  assert.equal(parsed.persisted, true)
  const malformed = cashBookSettingsFromRow({ receipt_number_prefix: '=SUM(A1)', receipt_number_width: 30, fiscal_year_start_month: 0 })
  assert.equal(malformed.receiptNumberPrefix, 'KB')
  assert.equal(malformed.receiptNumberWidth, 6)
  assert.equal(malformed.fiscalYearStartMonth, 1)
})

test('settings migration scopes preferences to a workspace and keeps writes behind the addon access RPC', () => {
  const migration = readFileSync(new URL('../../supabase/migrations/20261208100000.sql', import.meta.url), 'utf8')
  assert.match(migration, /company_id uuid primary key references public\.companies\(id\)/)
  assert.match(migration, /foreign key \(company_id, default_register_id\)[\s\S]*references public\.cash_book_registers\(company_id, id\)/)
  assert.match(migration, /cash_book_assert_access\(p_company_id, true\)/)
  assert.match(migration, /create policy cash_book_settings_owner_read[\s\S]*cash_book_settings_access_v1\(company_id, false\)/)
  assert.match(migration, /grant select on table public\.cash_book_settings to authenticated/)
  assert.match(migration, /cash_book_save_settings_v1[\s\S]*on conflict \(company_id\) do update/)
  assert.match(migration, /revoke all on table public\.cash_book_settings from public, anon, authenticated, service_role/)
  assert.doesNotMatch(migration, /grant (insert|update|delete).*cash_book_settings to authenticated/i)
  assert.match(migration, /does not allocate or renumber receipts/i)
})

test('settings API uses authorized workspace context and refuses persistence without the database RPC', () => {
  const api = readFileSync(new URL('../app/api/kassenbuch/settings/route.ts', import.meta.url), 'utf8')
  assert.match(api, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, false\)/)
  assert.match(api, /getCashBookRequestContext\(parsed\.data\.workspaceId, true, true\)/)
  assert.match(api, /cash_book_save_settings_v1/)
  assert.match(api, /cash_book_settings_unavailable/)
  assert.match(api, /cash_book_settings_save_failed/)
  assert.match(api, /Cache-Control': 'private, no-store'/)
})

test('Kassenbuch preferences are workspace-loaded and applied only to its own defaults and displays', () => {
  const page = readFileSync(new URL('../app/(app)/kassenbuch/page.tsx', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../components/cash-book/cash-book-settings-panel.tsx', import.meta.url), 'utf8')
  const print = readFileSync(new URL('../components/cash-book/cash-book-print-document.tsx', import.meta.url), 'utf8')
  assert.match(page, /<CashBookSettingsPanel[\s\S]*workspaceId=\{currentCompanyId\}/)
  assert.match(page, /settingsWorkspaceId !== currentCompanyId/)
  assert.match(page, /workspaceSettings\.reconciliationInput/)
  assert.match(page, /cashBookSettings\.csvFormat|setCsvFormat\(settings\.csvFormat\)/)
  assert.match(panel, /\/api\/kassenbuch\/settings\?workspaceId=/)
  assert.match(panel, /defaultRegisterId[\s\S]*defaultReportingPeriod[\s\S]*receiptNumberPrefix/)
  assert.match(panel, /onSettingsLoaded\(payload\.settings as CashBookSettings, workspaceId\)/)
  assert.match(print, /data-density=\{density\}/)
  assert.match(panel, /href="\/app\/addons"/)
})

test('settings controls are translated in all supported locales', () => {
  const keys = Object.keys(cashBookSettingsDictionaries.en)
  for (const locale of ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const) {
    for (const key of keys) assert.ok(cashBookSettingsDictionaries[locale][key as keyof typeof cashBookSettingsDictionaries.en]?.trim(), `${locale} missing ${key}`)
  }
})
