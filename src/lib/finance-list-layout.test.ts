import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
const financeList = readFileSync(new URL('../components/finance/finance-list.tsx', import.meta.url), 'utf8')
const incomePage = readFileSync(new URL('../app/(app)/income/page.tsx', import.meta.url), 'utf8')
const expensesPage = readFileSync(new URL('../app/(app)/expenses/page.tsx', import.meta.url), 'utf8')
const transactionsPage = readFileSync(new URL('../app/(app)/transactions/page.tsx', import.meta.url), 'utf8')
const productsPage = readFileSync(new URL('../app/(app)/products/page.tsx', import.meta.url), 'utf8')

test('mobile finance rows give amount and conversion metadata a full-width row', () => {
  assert.match(css, /\.finance-list-grid\s*{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0, 1fr\) max-content/)
  assert.match(css, /\.finance-list-grid > :nth-child\(4\)\s*{\s*grid-column:\s*1 \/ 3;\s*grid-row:\s*3/)
  assert.match(financeList, /grid min-w-0 max-w-full grid-cols-1 gap-y-1 text-right/)
  assert.match(financeList, /whitespace-normal break-words text-left text-xs leading-4 text-amber-800/)
  assert.match(financeList, /<span>\{conversionStatus\.label\}<\/span>/)
  assert.match(financeList, /<p id=\{conversionDetailsId\} role="note" hidden=\{!conversionDetailsOpen\}/)
})

test('desktop finance list retains its six-column table layout', () => {
  assert.match(css, /@media \(min-width:\s*1024px\)\s*{\s*\.finance-list-header,\s*\.finance-list-grid\s*{[\s\S]*grid-template-columns:\s*minmax\(0, 1\.6fr\)[\s\S]*minmax\(14rem, 1\.2fr\) 6rem 44px/)
})

test('finance toolbar adapts one mounted set of controls to mobile disclosures and desktop rows', () => {
  const toolbar = financeList.slice(financeList.indexOf('export function FinanceToolbar'), financeList.indexOf('interface FinanceDateFiltersProps'))
  const layouts = toolbar.slice(toolbar.indexOf('if (compact) return (')).split('\n  return (')
  assert.equal(layouts.length, 2)
  for (const layout of layouts) {
    for (const control of ['{filters}', '{sorting}', '{utilities}']) {
      assert.equal(layout.split(control).length - 1, 1, `${control} should only be mounted once per layout`)
    }
  }
  assert.equal((toolbar.match(/<summary/g) ?? []).length, 3)
  assert.match(toolbar, /lg:block lg:space-y-3/)
  assert.match(toolbar, /lg:hidden/)
  assert.match(toolbar, /lg:flex/)
  assert.match(toolbar, /alwaysVisibleFilters &&/)
  assert.match(toolbar, /alwaysVisibleFilters\}/)
  assert.match(toolbar, /matchMedia\('\(min-width: 1024px\)'\)/)
  assert.match(toolbar, /disclosure\.open = media\.matches/)
})

test('Income and Expenses render date labels and inputs outside disclosure menus', () => {
  for (const source of [incomePage, expensesPage]) {
    assert.match(source, /alwaysVisibleFilters=\{<FinanceDateFilters/)
    assert.doesNotMatch(source, /<input type="date" value=\{filterFromDate\}/)
  }
  assert.match(financeList, /<span>\{fromLabel\}<\/span>[\s\S]*<input type="date" lang=\{locale\}/)
  assert.match(financeList, /<span>\{toLabel\}<\/span>[\s\S]*<input type="date" lang=\{locale\}/)
  assert.match(financeList, /role="alert" className="text-sm text-red-700/)
})

test('Income, Expenses and Transactions render date-only values in the active UI locale', () => {
  for (const [name, source, record] of [
    ['Income', incomePage, 'income'],
    ['Expenses', expensesPage, 'expense'],
    ['Transactions', transactionsPage, 'transaction'],
  ] as const) {
    assert.ok(source.includes(`date={new Date(\`\${${record}.date}T00:00:00\`).toLocaleDateString(intlLocale)}`), name)
  }
})

test('Income and Expenses expose category filters while Expense Saved Views retain the selection', () => {
  assert.match(incomePage, /value=\{categoryFilter\} onChange=\{\(value\) => \{ setCategoryFilter\(value\); setSelectedIncomeIds\(\[\]\) \}\}/)
  assert.match(expensesPage, /value=\{categoryFilter\} onChange=\{\(value\) => \{ setCategoryFilter\(value\); setSelectedExpenseIds\(\[\]\) \}\}/)
  assert.match(expensesPage, /state=\{\{ searchQuery, categoryFilter,/)
  assert.match(expensesPage, /filterFinanceRecordsByDate\(expenses, filterFromDate, filterToDate\)\.filter\(\(expense\) => \{[\s\S]*return matchesSearch && \(!categoryFilter \|\| expense\.category === categoryFilter\)/)
})

test('existing Saved Views use the same compact control layout where supported', () => {
  assert.match(productsPage, /kind="products"[\s\S]*?compact/)
  assert.match(expensesPage, /kind="expenses"[\s\S]*?compact/)
  assert.doesNotMatch(incomePage, /<SavedTableViews/)
  assert.doesNotMatch(transactionsPage, /<SavedTableViews/)
})
