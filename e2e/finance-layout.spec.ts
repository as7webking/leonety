import { expect, test } from '@playwright/test'

test('finance lists keep amounts, warnings, selection and actions accessible', async ({ page }, info) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321')
  test.setTimeout(120000)
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(process.env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  const date = new Date().toISOString().slice(0, 10)
  // Keep the UI regression read-only, including the missing-rate edge case.
  await page.route(/\/rest\/v1\/(incomes|expenses)\?/, route => {
    if (route.request().method() !== 'GET') return route.abort()
    const json = Array.from({ length: 24 }, (_, i) => ({
      // Same-day ties sort by ID. Keep the FX and standard rows on page one.
      id: String(i).padStart(2, '0') + '-' + (route.request().url().includes('/incomes?') ? 'income' : 'expense'),
      date, title: 'Studio ' + i,
      description: i === 1 ? 'Design and development '.repeat(5) : 'Consulting',
      amount: i === 0 ? 1234567890.12 : 95, currency: i === 0 ? 'JPY' : 'EUR',
      category: 'Services', workspace_currency: 'EUR', workspace_amount: i === 0 ? null : 95,
    }))
    return route.fulfill({ json })
  })
  for (const path of ['income', 'expenses', 'transactions']) {
    await page.goto('/app/' + path)
    const rows = page.locator('article.finance-list-grid')
    await expect(rows).toHaveCount(path === 'transactions' ? 25 : 24)
    const dismiss = page.locator('[data-pwa-installer] button').last()
    if (await dismiss.isVisible()) await dismiss.click()
    const toolbar = page.locator('[data-finance-header]')
    if (page.viewportSize()!.width >= 1024) {
      for (const [width, height] of [[1280, 720], [1440, 900], [1920, 1080], [820, 1180]]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => window.scrollTo({ top: 420, behavior: 'instant' }))
        if (width >= 1280) {
          await expect.poll(async () => (await toolbar.boundingBox())!.y).toBe(0)
          await expect.poll(async () => Math.abs((await page.locator('.finance-list-header').boundingBox())!.y -
            (await toolbar.boundingBox())!.height)).toBeLessThan(1)
          const name = 'Sort & group'
          const sort = toolbar.getByRole('button', { name })
          await sort.press('Enter')
          const menu = toolbar.getByRole('group', { name })
          await expect(menu).toBeInViewport({ ratio: 1 })
          await menu.locator('button').first().click({ trial: true })
          await page.keyboard.press('Escape')
          await expect(menu).toBeHidden()
        } else {
          await expect.poll(async () => (await toolbar.boundingBox())!.y).toBeLessThan(0)
        }
        await page.screenshot({ path: info.outputPath(path + '-scroll-' + width + '.png'), animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
      }
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    }
    const header = page.locator('.finance-list-header input')
    const first = rows.first().getByRole('checkbox')
    await first.check()
    await expect(header).toHaveJSProperty('indeterminate', true)
    await header.check()
    await expect(header).toHaveJSProperty('indeterminate', false)
    await expect(rows.last().getByRole('checkbox')).toBeChecked()
    await header.uncheck()
    await expect(first).not.toBeChecked()
    const warning = rows.locator('button[aria-controls]').first()
    await warning.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await warning.click()
    await expect(rows.getByRole('note')).toBeVisible()
    await page.screenshot({ path: info.outputPath(path + '-fx.png'), scale: 'css', animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
    await page.keyboard.press('Escape')
    const standard = rows.filter({ hasText: 'Studio 3' }).first()
    if (page.viewportSize()!.width >= 1024) {
      const height = (await standard.boundingBox())!.height
      expect(height).toBeGreaterThanOrEqual(52)
      expect(height).toBeLessThanOrEqual(60)
    }
    expect(await rows.evaluateAll(items => items.every(row => {
      const amount = row.children[3].children[0]
      return amount.scrollWidth <= amount.clientWidth && row.getBoundingClientRect().right <= innerWidth
    }))).toBe(true)
    if (path !== 'transactions') {
      const trigger = standard.locator('button[popovertarget]')
      await trigger.click()
      const panel = standard.locator('[popover]')
      await expect(panel).toBeInViewport()
      await expect(panel.getByRole('button')).toHaveCount(3)
      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
    }
    const pagination = page.locator('main nav').filter({ has: page.locator('select') }).last()
    await pagination.locator('select').selectOption('10')
    await expect(rows).toHaveCount(10)
    await pagination.getByRole('button').last().click()
    await expect(pagination).toContainText('11–20')
    await pagination.getByRole('button').first().click()
    await header.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await page.evaluate(() => window.scrollBy({ top: -80, behavior: 'instant' }))
    await page.screenshot({ path: info.outputPath(path + '.png'), scale: 'css', animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
  }
})
