import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { readFile } from 'node:fs/promises'

test('finance shows original, historical and unavailable conversions without changing records', async ({ page }, info) => {
  const url = 'http://127.0.0.1:55321'
  const email = 'synthetic-e2e@example.invalid'
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== url ||
    process.env.E2E_ALLOW_MUTATIONS !== 'YES' || process.env.E2E_TEST_EMAIL !== email)
  test.setTimeout(150000)
  const password = process.env.E2E_TEST_PASSWORD!
  const db = createClient(url, process.env.E2E_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: { user } } = await db.auth.signInWithPassword({ email, password })
  const { data: company } = await db.from('companies').select('id').eq('owner_id', user!.id)
    .eq('name', 'E2E Synthetic Workspace A').eq('currency', 'EUR').single().throwOnError()
  const marker = crypto.randomUUID()
  const tables = ['incomes', 'expenses']
  const activation = async () => (await db.from('workspace_addon_activations').select('addon_id')
    .eq('company_id', company.id).eq('enabled', true).throwOnError()).data
  const toggle = async (enabled: boolean) => {
    const response = await page.request.patch('/api/addons', {
      data: { workspaceId: company.id, addonId: 'kassenbuch-de', enabled },
    })
    expect(response.ok()).toBe(true)
    expect(await activation()).toEqual(enabled ? [{ addon_id: 'kassenbuch-de' }] : [])
  }
  let restore = false
  const snapshot = () => Promise.all(tables.map(async table => (await db.from(table).select('*')
    .eq('company_id', company.id).eq('reference', marker).order('id').throwOnError()).data))
  try {
    for (const table of tables) {
      const income = table === 'incomes'
      const base = { company_id: company.id, category: income ? 'Sales' : 'Services', reference: marker,
        amount: 100, currency: 'AZN', workspace_currency: 'EUR', description: 'Studio', date: '2026-01-15' }
      await db.from(table).insert([
        { ...base, title: income ? 'Studio design' : 'Studio equipment', workspace_amount: 51.25,
          exchange_rate: 0.5125, exchange_rate_date: '2026-01-14', exchange_rate_at: '2026-01-15T12:05:32Z', exchange_rate_source: 'Synthetic' },
        { ...base, title: income ? 'Studio consulting' : 'Studio travel', workspace_amount: null, exchange_rate: 1 },
        { ...base, title: income ? 'Studio rental' : 'Studio supplies', currency: 'EUR', workspace_amount: 100, exchange_rate: 1 },
      ]).throwOnError()
    }
    const before = await snapshot()
    await page.goto('/login')
    await page.waitForLoadState('networkidle')
    await page.locator('input[name=email]').fill(email)
    await page.locator('input[name=password]').fill(password)
    await page.locator('form button[type=submit]').click()
    await page.waitForURL('**/app/dashboard')
    if (info.project.name === 'webkit-iphone' && process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true'
      && (await activation()).some(row => row.addon_id === 'kassenbuch-de')) {
      restore = true
      await toggle(false)
    }
    let requests = 0
    page.on('request', request => {
      if (request.url().includes('/api/exchange-rates?from=AZN&to=EUR')) requests++
    })
    const live = process.env.E2E_FX_LIVE === 'YES'
    for (const path of ['transactions', 'income', 'expenses']) {
      requests = 0
      if (live && path === 'expenses') await page.clock.install()
      const response = live && page.waitForResponse(r => r.url().endsWith('/api/exchange-rates?from=AZN&to=EUR'))
      const dates = path === 'transactions' ? '?txFrom=2026-01-01&txTo=2026-01-31' : ''
      await page.goto('/app/' + path + dates)
      const search = page.locator('main input[type=search]')
      await search.waitFor({ state: 'attached' })
      const summary = page.locator('main details').filter({ has: page.locator('input[type=search]') }).locator('summary')
      if (!await search.isVisible()) await summary.click()
      await search.fill('Studio')
      if (await summary.isVisible()) await summary.click()
      const rows = page.locator('article.finance-list-grid')
      await expect(rows).toHaveCount(path === 'transactions' ? 6 : 3)
      await page.waitForLoadState('networkidle')
      const dismiss = page.locator('[data-pwa-installer] button').last()
      if (await dismiss.isVisible()) await dismiss.click()
      const historical = rows.filter({ hasText: /Studio (design|equipment)/ }).first()
      const missing = rows.filter({ hasText: /Studio (consulting|travel)/ }).first()
      const fx = (row: typeof rows) => row.getByRole('button', { name: /Exchange rate details/ })
      await expect(fx(rows.filter({ hasText: /Studio (rental|supplies)/ }))).toHaveCount(0)
      await expect(historical).toContainText('51.25')
      await expect(historical).toContainText('100.00')
      await expect(historical).toContainText('AZN')
      await expect(fx(historical)).toContainText('Booked')
      await expect(rows.locator('[class*="bg-yellow-"], [class*="bg-amber-"]')).toHaveCount(0)
      await expect(fx(missing)).toBeVisible()
      await expect(fx(missing)).toHaveAccessibleName(/No verified historical conversion/)
      await expect(fx(missing).locator('svg')).toBeVisible()
      expect(requests).toBe(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
      if (info.project.name.includes('iphone')) await rows.first().evaluate(row => row.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await page.screenshot({ path: info.outputPath(path + '.png'), animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
      await fx(historical).focus()
      await page.keyboard.press('Enter')
      const detail = page.locator('[popover]:visible')
      await expect(detail).toContainText('0.5125 EUR')
      await expect(detail).toContainText('1/14/2026')
      await expect(detail.locator('time').first()).toHaveAttribute('datetime', /^2026-01-15T12:05:32/)
      if (response) {
        const result = await response
        expect(result.status()).toBe(200)
        const quote = await result.json()
        expect(quote).toMatchObject({ provider: 'frankfurter', from: 'AZN', to: 'EUR' })
        const day = new Date(quote.rateDate + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC' })
        const latest = detail.locator('div').filter({ hasText: 'Indicative' }).last()
        await expect(latest).toContainText(day)
        await expect(latest).toContainText('Not used in accounting totals.')
        await expect(latest.locator('time')).toHaveAttribute('datetime', quote.fetchedAt)
        const converted = (Number(quote.rate) * 100).toFixed(2)
        await expect(latest).toContainText('≈ €' + converted)
        await expect(fx(missing)).toContainText('Indicative')
        await expect(fx(missing)).toContainText(converted)
        console.log(path, quote.rate, quote.rateDate, quote.fetchedAt)
      }
      await expect(detail).not.toContainText('Loading current')
      await page.screenshot({ path: info.outputPath(path + '-details.png'), animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
      await page.keyboard.press('Escape')
      await fx(missing).click()
      await expect(detail).toContainText('No verified historical conversion')
      await expect(detail).not.toContainText('1 AZN = 1 EUR')
      await page.keyboard.press('Escape')
      expect(requests).toBe(1)
      if (path === 'transactions' && info.project.name === 'chromium-desktop') {
        await search.fill('Studio design')
        await expect(rows).toHaveCount(1)
        await page.getByRole('button', { name: 'Import & export' }).click()
        await page.getByRole('button', { name: /EKS/ }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByRole('checkbox').check()
        const download = page.waitForEvent('download')
        await dialog.getByRole('button', { name: /EKS/ }).click()
        expect(await readFile(await (await download).path(), 'utf8')).toContain('"2026-01";"51,25";"0,00";"51,25";"EUR"')
      }
    }
    await page.route('**/api/exchange-rates?from=AZN&to=EUR', route => route.fulfill({ status: 503 }))
    if (live) {
      await page.clock.fastForward(16 * 60 * 1000)
      await expect(page.locator('article').filter({ hasText: 'Studio travel' })).toContainText('Stale cache')
      expect(requests).toBe(2)
    }
    await page.goto('/app/transactions?txSearch=Studio&txFrom=2026-01-01&txTo=2026-01-31')
    const unavailable = page.locator('article').filter({ hasText: 'Studio consulting' })
    await expect(unavailable).toContainText('Conversion unavailable')
    await expect(unavailable).toContainText('AZN')
    await expect(page.locator('article').filter({ hasText: 'Studio design' })).toContainText('51.25')
    expect(await snapshot()).toEqual(before)
  } finally {
    if (restore) await toggle(true)
    for (const table of tables) await db.from(table).delete().eq('company_id', company.id).eq('reference', marker).throwOnError()
  }
})
