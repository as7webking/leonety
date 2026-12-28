import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
// @ts-expect-error Node's native TypeScript runner requires explicit extensions.
import { financeUiDictionaries } from './finance-ui-i18n.ts'
// @ts-expect-error Node's native TypeScript runner requires explicit extensions.
import { formatBusinessDate, FINANCE_PAGE_SIZES, filterFinanceRecordsByDate, formatHistoricalRateDetail, getFinanceDatePreset, getFinanceDatePresetRange, isValidOptionalDateRange, matchesFinanceSearch, matchesOptionalDateRange, normalizeFinancePageSize, paginateFinanceRecords, selectFinanceRecordsForPrint, sortFinanceRecords } from './finance-ui.ts'

const locales = ['en', 'de', 'ru', 'tr', 'uk', 'pl', 'fr'] as const

test('date-only display does not cross midnight at either edge of UTC', () => {
  const previous = process.env.TZ
  try {
    for (const zone of ['America/Los_Angeles', 'Pacific/Kiritimati', 'Europe/Berlin']) {
      process.env.TZ = zone
      assert.equal(formatBusinessDate('2026-03-29', 'de-DE'), '29.3.2026')
      assert.equal(formatBusinessDate('2026-10-25', 'en-US'), '10/25/2026')
    }
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('creation order respects DST offsets, late entry and missing audit data', () => {
  const rows = [
    { id: 'early', date: '2026-10-25', created_at: '2026-10-25T02:55:00+02:00', amount: 1 },
    { id: 'late', date: '2026-10-23', created_at: '2026-10-25T02:05:00+01:00', amount: 2 },
    { id: 'unknown', date: '2026-10-26', created_at: null, amount: 3 },
  ]
  assert.deepEqual(sortFinanceRecords(rows, 'created', 'desc', 'de').map(r => r.id), ['late', 'early', 'unknown'])
  assert.deepEqual(sortFinanceRecords(rows, 'created', 'asc', 'de').map(r => r.id), ['early', 'late', 'unknown'])
  assert.deepEqual(filterFinanceRecordsByDate(rows, '2026-10-23', '2026-10-23'), [rows[1]])
})

test('calendar input and imported dates stay independent of the audit instant', async () => {
  const { localDateInputValue } = await import(new URL('./finance-ui.ts', import.meta.url).href)
  const { parseTransactionDate } = await import(new URL('./transaction-utils.ts', import.meta.url).href)
  assert.equal(localDateInputValue(new Date(2026, 0, 1, 0, 1)), '2026-01-01')
  assert.equal(localDateInputValue(new Date(2026, 11, 31, 23, 59)), '2026-12-31')
  assert.equal(parseTransactionDate('29.02.2024'), '2024-02-29')
  for (const invalid of ['29.02.2026', '2026-04-31', '2026-03-01T00:00:00Z']) {
    assert.equal(parseTransactionDate(invalid), '')
  }
  const rows = [
    { id: 'a', amount: 1, date: '2026-01-01', created_at: '2026-02-02T00:00:00.000102+01:00' },
    { id: 'b', amount: 2, date: '2026-01-01', created_at: '2026-02-01T23:00:00.000101Z' },
    { id: 'c', amount: 3, date: '2026-01-01', created_at: '2026-02-02T00:30:00+02:00' },
  ]
  assert.deepEqual(filterFinanceRecordsByDate(rows, '2026-01-01', '2026-01-01'), rows)
  assert.deepEqual(sortFinanceRecords(rows, 'date', 'desc', 'en').map(row => row.id), ['c', 'b', 'a'])
})
const requiredKeys = Object.keys(financeUiDictionaries.en)

test('finance UI labels have complete seven-locale coverage', () => {
  for (const locale of locales) {
    assert.deepEqual(Object.keys(financeUiDictionaries[locale]).sort(), [...requiredKeys].sort())
    for (const key of requiredKeys) assert.ok(financeUiDictionaries[locale][key]?.trim(), `${locale}:${key}`)
  }
})

test('page-size labels and title-sort labels are available in all supported locales', () => {
  for (const locale of locales) {
    assert.ok(financeUiDictionaries[locale]['finance.pageSize'])
  }
  const translations = readFileSync(new URL('./i18n.ts', import.meta.url), 'utf8')
  assert.equal((translations.match(/'common\.sortTitle':/g) ?? []).length, locales.length)
})

test('finance sorting supports date, amount and title with deterministic ID tie-breaking', () => {
  const records = [
    { id: 'b', date: '2026-01-02', amount: 20, title: 'Beta' },
    { id: 'a', date: '2026-01-02', amount: 20, title: 'Alpha' },
    { id: 'c', date: '2026-01-01', amount: 10, title: 'alpha' },
  ]
  assert.deepEqual(sortFinanceRecords(records, 'date', 'desc', 'en'), ['a', 'b', 'c'].map((id) => records.find((row) => row.id === id)))
  assert.deepEqual(sortFinanceRecords(records, 'amount', 'asc', 'en').map((row) => row.id), ['c', 'a', 'b'])
  assert.deepEqual(sortFinanceRecords(records, 'title', 'asc', 'en').map((row) => row.id), ['a', 'c', 'b'])
  assert.deepEqual(sortFinanceRecords(records, 'title', 'desc', 'en').map((row) => row.id), ['b', 'a', 'c'])
})

test('finance pagination covers every sorted record exactly once for each supported page size', () => {
  assert.deepEqual(FINANCE_PAGE_SIZES, [10, 25, 50, 100])
  const records = Array.from({ length: 237 }, (_, index) => index)
  for (const pageSize of [10, 25, 50, 100]) {
    const pages = []
    const first = paginateFinanceRecords(records, 1, pageSize)
    for (let page = 1; page <= first.totalPages; page += 1) {
      pages.push(...paginateFinanceRecords(records, page, pageSize).items)
    }
    assert.deepEqual(pages, records)
    assert.equal(paginateFinanceRecords(records, 999, pageSize).page, first.totalPages)
  }
  assert.equal(normalizeFinancePageSize('50'), 50)
  assert.equal(normalizeFinancePageSize(20), 25)
  assert.deepEqual(paginateFinanceRecords([], 1, 25), { items: [], page: 1, pageSize: 25, totalPages: 1 })
})

test('verified historical rate metadata is formatted locally without inventing unavailable details', () => {
  const detail = formatHistoricalRateDetail({
    rate: '0.54000000',
    source: 'Frankfurter',
    rateDate: '2026-09-30',
    fromCurrency: 'AZN',
    toCurrency: 'EUR',
    locale: 'en-GB',
    label: 'Rate',
  })
  assert.equal(detail, 'Rate: 1 AZN = 0.54 EUR · 30/09/2026 · Frankfurter')
  assert.equal(formatHistoricalRateDetail({ rate: '1', source: null, rateDate: null, fromCurrency: 'AZN', toCurrency: 'EUR', locale: 'en', label: 'Rate' }), null)
  assert.equal(formatHistoricalRateDetail({ rate: '1', source: null, rateDate: '2026-02-30', fromCurrency: 'AZN', toCurrency: 'EUR', locale: 'en', label: 'Rate' }), null)
})

test('print selection uses all filtered records by default and only selected filtered records when selected', () => {
  const dateFiltered = [{ id: 'in-range-1' }, { id: 'in-range-2' }]
  assert.deepEqual(selectFinanceRecordsForPrint(dateFiltered, []), dateFiltered)
  assert.deepEqual(selectFinanceRecordsForPrint(dateFiltered, ['in-range-2', 'outside-range']), [{ id: 'in-range-2' }])
  assert.deepEqual(selectFinanceRecordsForPrint(dateFiltered, ['outside-range']), [])
})

test('income, expenses and transactions use the shared finance list architecture', () => {
  for (const route of ['income', 'expenses', 'transactions']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, route === 'transactions' ? /<FinanceToolbar/ : /<RecordToolbar/)
    assert.match(source, /FinanceListShell/)
    assert.match(source, /FinanceListRow/)
    assert.match(source, /FinanceEmptyState/)
  }
})

test('selectable finance modules place selection through the shared row slot', () => {
  const income = readFileSync(new URL('../app/(app)/income/page.tsx', import.meta.url), 'utf8')
  const transactions = readFileSync(new URL('../app/(app)/transactions/page.tsx', import.meta.url), 'utf8')
  assert.match(income, /FinanceSelectionBar/)
  assert.match(income, /selection=\{/)
  assert.match(transactions, /finance\.selectVisible/)
  assert.match(transactions, /selection=\{/)
})

test('shared mobile rows give finance amounts a full-width line and preserve desktop columns', () => {
  const component = readFileSync(new URL('../components/finance/finance-list.tsx', import.meta.url), 'utf8')
  const styles = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')

  assert.match(component, /finance-list-actions-without-selection/)
  assert.match(component, /justify-start gap-2 lg:flex-nowrap lg:justify-center/)
  assert.match(styles, /> :nth-child\(3\)[\s\S]*grid-row: 2/)
  assert.match(styles, /> :nth-child\(4\)[\s\S]*grid-column: 1 \/ 3;[\s\S]*grid-row: 3/)
  assert.match(styles, /> :nth-child\(5\)[\s\S]*grid-row: 4/)
  assert.match(styles, /> :nth-child\(6\)[\s\S]*grid-row: 4/)
  assert.match(styles, /grid-template-columns: minmax\(0, 1fr\) max-content/)
  assert.match(styles, /@media \(min-width: 1024px\)[\s\S]*grid-template-columns: minmax\(0, 1\.6fr\)[\s\S]*minmax\(14rem, 1\.2fr\)/)
})

test('income and expense rows constrain conversion details beside action columns', () => {
  const component = readFileSync(new URL('../components/finance/finance-list.tsx', import.meta.url), 'utf8')
  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /currencySnapshot\.noSnapshot/)
    assert.match(source, /<FinanceFx record=/)
    assert.match(source, /actions=\{<FinanceRowActions[\s\S]*?onDelete=/)
  }
  assert.match(component, /\{amount\}/)
  assert.match(component, /lg:flex-nowrap/)
})

test('conversion status stays separate from the unbroken amount and remains keyboard/touch expandable', () => {
  const component = readFileSync(new URL('../components/finance/finance-list.tsx', import.meta.url), 'utf8')
  const transactions = readFileSync(new URL('../app/(app)/transactions/page.tsx', import.meta.url), 'utf8')
  assert.match(transactions, /<FinanceFx record=/)
  assert.match(component, /grid-cols-1 gap-y-1 text-right/)
  const fx = readFileSync(new URL('../components/finance/finance-fx.tsx', import.meta.url), 'utf8')
  assert.match(fx, /overflow-x-auto whitespace-nowrap font-semibold leading-5 tabular-nums/)
  assert.match(fx, /\{amount\}\s*<button/)
  assert.doesNotMatch(fx, /bg-(amber|yellow)/)
  assert.match(fx, /type="button" popoverTarget=\{id\}/)
  assert.match(fx, /focus-visible:outline-2/)
  assert.match(fx, /id=\{id\} popover="auto" role="group" aria-label=/)
  assert.match(fx, /currencySnapshot\.noSnapshot/)
})

test('shared financial rows keep actions before the rightmost selection slot and compact spacing', () => {
  const component = readFileSync(new URL('../components/finance/finance-list.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
  assert.match(component, /min-h-14 min-w-0 gap-y-1 px-3 py-2/)
  assert.match(component, /\{actions\}[\s\S]*?selection && <div/)
  assert.match(css, /minmax\(14rem, 1\.2fr\) 6rem 44px/)
})

test('finance records use compact controls and keep print and export scopes distinct', () => {
  const toolbar = readFileSync(new URL('../components/finance/record-toolbar.tsx', import.meta.url), 'utf8')
  assert.match(toolbar, /<FinanceToolbar filtersLabel=/)
  assert.match(toolbar, /finance\.orderMenu/)
  assert.match(toolbar, /finance\.fileMenu/)
  assert.match(toolbar, /<dialog[\s\S]*finance\.selectedCount[\s\S]*finance\.printScope[\s\S]*finance\.exportScope/)
  assert.match(toolbar, /value="workspace".*currencySnapshot\.workspaceOnly/)
  assert.match(toolbar, /value="both".*currencySnapshot\.originalAndWorkspace/)
  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /onPrint=\{handlePrint\} onExport=\{handleExportCSV\}/)
    assert.match(source, /const printable\w+ = selectFinanceRecordsForPrint\(sorted\w+, selected\w+Ids\)/)
    assert.match(source, /group\w+\(printable\w+\)/)
    assert.match(source, /printCurrencyMode, setPrintCurrencyMode/)
    assert.match(source, /window\.print\(\)/)
    assert.match(source, /createHistoricalTransactionFxSnapshot/)
    assert.match(source, /\.from\('\w+'\)\.delete\(\)\.eq\('id', id\)\.eq\('company_id', currentCompany\.id\)/)
  }
})

test('Income and Expenses paginate filtered and sorted results while print keeps the full filtered set', () => {
  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /const \[pageSize, setPageSize\] = useState\(FINANCE_PAGE_SIZE\)/)
    assert.match(source, /paginateFinanceRecords\(sorted\w+, page, pageSize\)/)
    assert.match(source, /selectFinanceRecordsForPrint\(sorted\w+, selected\w+Ids\)/)
    assert.match(source, /pageSizeLabel=\{t\('finance\.pageSize'\)\}/)
    assert.match(source, /setPageSize\(value\); setPage\(1\)/)
  }
  for (const route of ['transactions']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /paginateFinanceRecords\(sortedTransactions, page, pageSize\)/)
    assert.match(source, /pageSizeLabel=\{t\('finance\.pageSize'\)\}/)
  }
})

test('Income and Expenses discard stale workspace loads and clear old workspace rows', () => {
  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /currentWorkspaceIdRef\.current = currentCompany\?\.id \?\? null/)
    assert.match(source, /requestId !== \w+LoadRequestRef\.current \|\| currentWorkspaceIdRef\.current !== currentCompany\.id/)
    assert.match(source, /set\w+\(\[\]\)[\s\S]*setSelected\w+Ids\(\[\]\)/)
  }
})

test('bulk selection label is left of the right-aligned checkbox without changing selection actions', () => {
  const component = readFileSync(new URL('../components/finance/finance-list.tsx', import.meta.url), 'utf8')
  const bar = component.slice(component.indexOf('export function FinanceSelectionBar'), component.indexOf('interface FinanceEmptyStateProps'))
  assert.match(bar, /input.indeterminate = partial && !checked/)
  assert.ok(bar.indexOf('{selectVisibleLabel}') < bar.indexOf('<input type="checkbox"'))
  assert.match(bar, /checked=\{checked\} onChange=\{\(event\) => onCheckedChange\(event\.target\.checked\)\}/)
})

test('Income and Expenses retain separate input contracts while keeping CRUD and FX handlers', () => {
  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /const handleSubmit = async/)
    assert.match(source, /const handleEdit = \(/)
    assert.match(source, /const handleDuplicate = async/)
    assert.match(source, /const handleDelete = async/)
    assert.match(source, /transactionFxInputsChanged\(editingEntry, validatedData\)/)
    assert.match(source, /fxResult\?\.snapshot/)
  }
})

test('workspace selector truncates long names while preserving their full option label', () => {
  const selector = readFileSync(new URL('../components/app-select.tsx', import.meta.url), 'utf8')
  const workspace = readFileSync(new URL('../components/app-shell/workspace-selector-client.tsx', import.meta.url), 'utf8')
  assert.match(selector, /<span className="truncate">\{selected\?\.label/)
  assert.match(workspace, /label: `\$\{company\.name\} \(\$\{company\.type\}\)`/)
})

test('transactions use the dedicated localized empty-state title', () => {
  const source = readFileSync(new URL('../app/(app)/transactions/page.tsx', import.meta.url), 'utf8')
  assert.match(source, /emptyTitle=\{t\('finance\.noTransactionsYet'\)\}/)
  assert.equal(financeUiDictionaries.en['finance.noTransactionsYet'], 'No transactions yet')
})

test('income and expenses expose the same edit, duplicate and delete action order', () => {
  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    const actions = source.match(/actions=\{<FinanceRowActions[\s\S]*?\/>\}/)?.[0] ?? ''
    assert.ok(actions.indexOf('handleEdit') >= 0, `${route}: edit action missing`)
    assert.ok(actions.indexOf('handleDuplicate') > actions.indexOf('handleEdit'), `${route}: duplicate must follow edit`)
    assert.ok(actions.indexOf('setDeleteId') > actions.indexOf('handleDuplicate'), `${route}: delete must follow duplicate`)
  }
})

test('expense title is required while description remains optional', () => {
  const source = readFileSync(new URL('../app/(app)/expenses/page.tsx', import.meta.url), 'utf8')
  assert.match(source, /t\('expenses\.titleRequired'\)/)
  assert.match(source, /aria-label=\{t\('expenses\.titleName'\)\}[\s\S]*?required/)
  assert.match(source, /aria-label=\{t\('expenses\.descriptionOptional'\)\}[\s\S]*?maxLength=\{255\} \/>/)
})

test('finance search is case-insensitive and ignores empty optional fields', () => {
  assert.equal(matchesFinanceSearch('  CHAT  ', ['ChatGPT Plus', null, undefined]), true)
  assert.equal(matchesFinanceSearch('software', ['ChatGPT Plus', 'Subscription', 'Software']), true)
  assert.equal(matchesFinanceSearch('fuel', ['ChatGPT Plus', null, 'Software']), false)
  assert.equal(matchesFinanceSearch('  ', [null]), true)
})

test('income and expenses default to all dates while explicit date filters remain inclusive', () => {
  const dates = ['2021-04-12', '2024-09-03', '2026-11-14']
  assert.deepEqual(dates.filter((date) => matchesOptionalDateRange(date, '', '')), dates)
  assert.deepEqual(dates.filter((date) => matchesOptionalDateRange(date, '2024-09-03', '')), ['2024-09-03', '2026-11-14'])
  assert.deepEqual(dates.filter((date) => matchesOptionalDateRange(date, '', '2024-09-03')), ['2021-04-12', '2024-09-03'])
  assert.deepEqual(dates.filter((date) => matchesOptionalDateRange(date, '2024-09-03', '2024-09-03')), ['2024-09-03'])

  for (const route of ['income', 'expenses']) {
    const source = readFileSync(new URL(`../app/(app)/${route}/page.tsx`, import.meta.url), 'utf8')
    assert.match(source, /const \[filterFromDate, setFilterFromDate\] = useState\(''\)/)
    assert.match(source, /const \[filterToDate, setFilterToDate\] = useState\(''\)/)
    assert.match(source, /filterFinanceRecordsByDate\(/)
    assert.match(source, /from=\{filterFromDate\} to=\{filterToDate\}/)
  }
})

test('date-only filtering supports either boundary inclusively and rejects invalid ranges', () => {
  const records = [
    { id: 'before', date: '2026-01-01' },
    { id: 'start', date: '2026-01-10' },
    { id: 'end', date: '2026-01-20' },
    { id: 'after', date: '2026-01-21' },
  ]
  assert.deepEqual(filterFinanceRecordsByDate(records, '2026-01-10', '').map((record) => record.id), ['start', 'end', 'after'])
  assert.deepEqual(filterFinanceRecordsByDate(records, '', '2026-01-20').map((record) => record.id), ['before', 'start', 'end'])
  assert.deepEqual(filterFinanceRecordsByDate(records, '2026-01-10', '2026-01-20').map((record) => record.id), ['start', 'end'])
  assert.equal(isValidOptionalDateRange('2026-01-20', '2026-01-10'), false)
  assert.equal(isValidOptionalDateRange('2026-02-30', ''), false)
  assert.deepEqual(filterFinanceRecordsByDate(records, '2026-01-20', '2026-01-10'), [])
})

test('date filtering happens before pagination and period presets use local date boundaries', () => {
  const records = Array.from({ length: 30 }, (_, index) => ({ id: String(index), date: index < 4 ? '2026-02-01' : '2026-03-01' }))
  const matching = filterFinanceRecordsByDate(records, '2026-03-01', '2026-03-01')
  assert.equal(matching.length, 26)
  assert.equal(paginateFinanceRecords(matching, 1, 10).items.length, 10)
  const now = new Date(2026, 2, 15, 12)
  assert.deepEqual(getFinanceDatePresetRange('thisMonth', now), { fromDate: '2026-03-01', toDate: '2026-03-31' })
  assert.deepEqual(getFinanceDatePresetRange('lastMonth', now), { fromDate: '2026-02-01', toDate: '2026-02-28' })
  assert.deepEqual(getFinanceDatePresetRange('thisYear', now), { fromDate: '2026-01-01', toDate: '2026-12-31' })
  assert.equal(getFinanceDatePreset('2026-03-01', '2026-03-31', now), 'thisMonth')
  assert.equal(getFinanceDatePreset('', '', now), 'all')
  assert.equal(getFinanceDatePreset('2026-03-02', '', now), 'custom')
})
