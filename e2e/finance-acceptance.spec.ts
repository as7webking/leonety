import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { readFile } from 'node:fs/promises'

test('import synthetic transactions and reconcile filtered EKS totals', async ({ page }, info) => {
  const url = 'http://127.0.0.1:55321'
  const email = 'synthetic-e2e@example.invalid'
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== url ||
    process.env.E2E_ALLOW_MUTATIONS !== 'YES' || process.env.E2E_TEST_EMAIL !== email)
  test.setTimeout(180000)
  const password = process.env.E2E_TEST_PASSWORD!
  const db = createClient(url, process.env.E2E_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: { user } } = await db.auth.signInWithPassword({ email, password })
  const { data: company } = await db.from('companies').select('id').eq('owner_id', user!.id)
    .eq('name', 'E2E Synthetic Workspace A').eq('currency', 'EUR').single().throwOnError()
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.waitForLoadState('networkidle')
  const marker = crypto.randomUUID().slice(0, 12)
  const target = '/app/transactions?txSearch=' + marker + '&txFrom=2026-01-02&txTo=2026-01-31'
  await page.goto(target)
  await expect(page.locator('[data-app-shell] > aside')).toContainText('E2E Synthetic Workspace A')
  const dismiss = page.locator('[data-pwa-installer] button').last()
  if (await dismiss.isVisible()) await dismiss.click()
  const titles = Array.from({ length: 20 }, (_, i) => 'Studio ' + (i + 1) + ' ' + marker)
  const csv = ['type,date,title,description,category,amount,currency', ...titles.map((title, i) =>
    [i % 2 ? 'expense' : 'income', i ? '2026-01-15' : '2026-01-01', title, 'Design ' + (i + 1) + ' ' + marker,
      i % 2 ? 'Services' : 'Sales', i % 2 ? '2.50' : '10.00', 'EUR'].join(','))].join('\n')
  const rows = page.locator('article.finance-list-grid')
  try {
    await page.locator('main input[type=file]').setInputFiles({ name: 'studio.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(rows).toHaveCount(20)
    await page.reload()
    await expect(rows).toHaveCount(20)
    for (const table of ['incomes', 'expenses']) {
      const { data } = await db.from(table).select('id').eq('company_id', company.id)
        .in('title', titles).eq('imported_from_csv', true).throwOnError()
      expect(data).toHaveLength(10)
    }
    const mobile = info.project.name.includes('mobile') || info.project.name.includes('iphone')
    const sizes = mobile ? [[390, 844]] : [[1280, 720], [1440, 900], [1920, 1080], [820, 1180]]
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
      await expect(page.locator('main input[type=date]')).toHaveCount(2)
      await expect(page.getByRole('button', { name: 'Bulk Rename' })).toHaveCount(0)
      const visible = await rows.evaluateAll(items => items.filter(item => {
        const box = item.getBoundingClientRect()
        return box.top >= 0 && box.bottom <= innerHeight && document.elementFromPoint(box.x + 5, box.bottom - 1)?.closest('article') === item
      }).length)
      console.log(info.project.name, width, 'full rows:', visible)
      await page.screenshot({ path: info.outputPath(width + '.png'), scale: 'css', animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
    }
    if (!mobile) await page.setViewportSize({ width: 1280, height: 720 })
    const dates = page.locator('main input[type=date]')
    const select = rows.first().getByRole('checkbox')
    await select.check()
    await expect(page.getByRole('button', { name: 'Bulk Rename' })).toBeVisible()
    await select.uncheck()
    await dates.first().fill('2026-01-15')
    await expect(rows).toHaveCount(19)
    const files = page.getByRole('button', { name: 'Import & export' })
    const dialog = page.getByRole('dialog')
    await files.click()
    await page.getByRole('button', { name: /EKS/ }).click()
    await expect(dialog.locator('input[type=date]').first()).toHaveValue('2026-01-02')
    await dialog.getByRole('checkbox').check()
    await expect(dialog.locator('input[type=date]').first()).toHaveValue('2026-01-15')
    await dialog.getByRole('checkbox').uncheck()
    await expect(dialog.locator('input[type=date]').first()).toHaveValue('2026-01-02')
    await dialog.getByRole('checkbox').check()
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: /EKS/ }).click()
    expect(await readFile(await (await download).path(), 'utf8')).toContain('"2026-01";"90,00";"25,00";"65,00";"EUR"')
    await expect(rows).toHaveCount(19)
    await page.getByRole('button', { name: 'Reset filters' }).click()
    await expect(dates.first()).toHaveValue('')
    await page.goto(target)
    await expect(rows).toHaveCount(20)
    await files.click()
    await page.getByRole('button', { name: 'Print', exact: true }).click()
    await expect(dialog.getByRole('radio').first()).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: 'Use list filters' })).not.toBeChecked()
    await dialog.getByRole('checkbox', { name: /opening balance/i }).check()
    await page.screenshot({ path: info.outputPath('print.png'), scale: 'css', animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    if (mobile) return
    await page.emulateMedia({ media: 'print' })
    const opening = page.locator('.print-report').getByText('Opening balance:', { exact: true })
    await expect(opening).toBeVisible()
    await expect(opening.locator('..')).toContainText(/10[.,]00/)
    await page.emulateMedia({ media: 'screen' })
    await page.goto(target)
    await expect(rows).toHaveCount(20)
    const pagination = page.locator('main nav').filter({ has: page.locator('select') }).last()
    const pageSize = pagination.locator('select')
    const originalSize = await pageSize.inputValue()
    const titlesBefore = await rows.allTextContents()
    await pageSize.selectOption('10')
    await expect(rows).toHaveCount(10)
    await pagination.getByRole('button').last().click()
    await expect(pagination).toContainText('11–20')
    await expect(rows).toHaveText(titlesBefore.slice(10))
    await pagination.getByRole('button').first().click()
    await expect(rows).toHaveText(titlesBefore.slice(0, 10))
    await pageSize.selectOption(originalSize)
    await expect(rows).toHaveCount(20)
    const search = page.locator('main input[type=search]')
    await search.fill(titles[0])
    await expect(rows).toHaveCount(1)
    await search.fill(marker)
    const choose = async (field: number, option: number) => {
      await page.locator('main button[aria-haspopup=listbox]').nth(field).click()
      await page.getByRole('listbox').getByRole('option').nth(option).click()
    }
    await page.locator('main button[aria-pressed]').nth(1).click()
    await expect(rows).toHaveCount(10)
    await page.locator('main button[aria-pressed]').first().click()
    await page.locator('main button[aria-haspopup=listbox]').first().click()
    await page.getByRole('option', { name: 'Sales', exact: true }).click()
    await expect(rows).toHaveCount(10)
    await choose(0, 0)
    await page.getByRole('button', { name: 'Sort & group' }).click()
    await choose(1, 2)
    await expect(rows.first()).toContainText('10.00')
    await choose(2, 2)
    await expect(rows.first()).toContainText('2.50')
    for (const locale of ['de', 'ru', 'tr', 'uk', 'pl', 'fr', 'en']) {
      await page.context().addCookies([{ name: 'leonety-locale', value: locale, url: page.url() }])
      await page.goto(target)
      await expect(rows).toHaveCount(20)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    await page.goto(target)
    await expect(rows).toHaveCount(20)
    const created = 'Manual ' + marker
    titles.push(created)
    await page.getByRole('button', { name: 'Add Transaction', exact: true }).click()
    const form = page.locator('main form').filter({ has: page.locator('input[inputmode=decimal]') })
    await form.locator('input[inputmode=decimal]').fill('43.21')
    await form.locator('input:not([type])[placeholder]').fill(created)
    await form.locator('input:not([type])[required]').fill('Design ' + marker)
    await form.locator('button[type=submit]').click()
    const manual = rows.filter({ hasText: created })
    await expect(manual).toContainText('43.21')
    await manual.getByRole('button', { name: /Copy/ }).click()
    await expect(form.locator('input[inputmode=decimal]')).toHaveValue('43.21')
    await expect(form.locator('input:not([type])[placeholder]')).toHaveValue(created)
    for (const [path, title] of [['income', created], ['expenses', titles[1]]]) {
      await page.goto('/app/' + path)
      await page.locator('main input[type=search]').fill(title)
      const entry = rows.filter({ hasText: title })
      await entry.locator('[popovertarget]').click()
      await entry.getByRole('button', { name: 'Duplicate', exact: true }).click()
      await expect(entry).toHaveCount(2)
      await page.reload()
      await page.locator('main input[type=search]').fill(title)
      await expect(entry).toHaveCount(2)
    }
    await page.goto(target)
    await expect(rows).toHaveCount(23)
    if (process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true') {
      const sidebar = page.locator('[data-app-shell] > aside')
      await expect(sidebar.locator('nav a[href="/kassenbuch"]')).toBeVisible()
      await sidebar.locator('button[aria-haspopup=listbox]').first().click()
      await page.getByRole('option', { name: /Synthetic Workspace B/ }).click()
      await expect(sidebar).toContainText('Synthetic Workspace B')
      await expect(sidebar.locator('nav a[href="/kassenbuch"]')).toHaveCount(0)
    }
    await page.goto('/app/profile')
    await expect(page.locator('main h1').first()).toBeVisible()
  } finally {
    for (const table of ['incomes', 'expenses']) {
      await db.from(table).delete().eq('company_id', company.id).in('title', titles).throwOnError()
      const { data } = await db.from(table).select('id').eq('company_id', company.id).in('title', titles).throwOnError()
      expect(data).toHaveLength(0)
    }
    await db.auth.signOut({ scope: 'local' })
  }
})

test('bulk edit updates only opted-in fields on the selected page', async ({ page }, info) => {
  const url = 'http://127.0.0.1:55321'
  const email = 'synthetic-e2e@example.invalid'
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== url ||
    process.env.E2E_ALLOW_MUTATIONS !== 'YES' || process.env.E2E_TEST_EMAIL !== email)
  test.setTimeout(180000)
  const password = process.env.E2E_TEST_PASSWORD!
  const db = createClient(url, process.env.E2E_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: { user } } = await db.auth.signInWithPassword({ email, password })
  const { data: company } = await db.from('companies').select('id').eq('owner_id', user!.id)
    .eq('name', 'E2E Synthetic Workspace A').eq('currency', 'EUR').single().throwOnError()
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.waitForLoadState('networkidle')
  const marker = crypto.randomUUID().slice(0, 12)
  const target = '/app/transactions?txSearch=' + marker
  await page.goto(target)
  await expect(page.locator('[data-app-shell] > aside')).toContainText('E2E Synthetic Workspace A')
  const dismiss = page.locator('[data-pwa-installer] button').last()
  if (await dismiss.isVisible()) await dismiss.click()
  const titles = Array.from({ length: 20 }, (_, i) => 'Studio ' + (i + 1) + ' ' + marker)
  try {
    for (const table of ['incomes', 'expenses']) {
      const records = titles.filter((_, i) => i % 2 === (table === 'incomes' ? 0 : 1)).map(title => ({
        title, company_id: company.id, description: marker, currency: 'EUR',
        amount: table === 'incomes' ? 10 : 2.5, category: table === 'incomes' ? 'Sales' : 'Services',
        date: title === titles[0] ? '2026-01-01' : '2026-01-15',
      }))
      await db.from(table).insert(records).throwOnError()
    }
    await page.reload()
    const rows = page.locator('article.finance-list-grid')
    await expect(rows).toHaveCount(20, { timeout: 30000 })
    const select = rows.first().getByRole('checkbox')
    await select.check()
    const edit = page.getByRole('button', { name: 'Bulk edit', exact: true })
    await edit.press('Enter')
    const modal = page.locator('dialog[open]')
    const apply = modal.locator('button[type=submit]')
    await expect(apply).toBeDisabled()
    await modal.getByRole('checkbox', { name: 'Note', exact: true }).check()
    await expect(apply).toBeDisabled()
    await modal.getByRole('checkbox', { name: /Clear value/ }).check()
    await expect(apply).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(edit).toBeFocused()
    await select.uncheck()
    await page.locator('.finance-list-header input').check()
    await edit.click()
    await modal.getByRole('checkbox', { name: 'Note', exact: true }).check()
    await modal.getByRole('textbox', { name: 'Note' }).fill(marker)
    await expect(apply).toBeInViewport()
    await page.screenshot({ path: info.outputPath('bulk.png'), scale: 'css', style: 'nextjs-portal {display:none!important}' })
    await apply.click()
    await expect(modal).toHaveCount(0)
    await expect(edit).toHaveCount(0)
    for (const table of ['incomes', 'expenses']) {
      const { data } = await db.from(table).select('note,category,date,amount,title').eq('company_id', company.id)
        .in('title', titles).throwOnError()
      expect(data).toHaveLength(10)
      for (const row of data!) {
        expect(row.note).toBe(marker)
        expect(row.category).toBe(table === 'incomes' ? 'Sales' : 'Services')
        expect(Number(row.amount)).toBe(table === 'incomes' ? 10 : 2.5)
        expect(row.date).toBe(row.title === titles[0] ? '2026-01-01' : '2026-01-15')
      }
    }
  } finally {
    for (const table of ['incomes', 'expenses']) {
      await db.from(table).delete().eq('company_id', company.id).in('title', titles).throwOnError()
      const { data } = await db.from(table).select('id').eq('company_id', company.id).in('title', titles).throwOnError()
      expect(data).toHaveLength(0)
    }
    await db.auth.signOut({ scope: 'local' })
  }
})
