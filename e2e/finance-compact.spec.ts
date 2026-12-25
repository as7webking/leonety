import { expect, test } from '@playwright/test'

test('finance screens fit desktop, tablet and phone widths', async ({ page }, info) => {
  const email = 'synthetic-e2e@example.invalid'
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' ||
    process.env.E2E_TEST_EMAIL !== email)
  test.setTimeout(180000)
  const mobile = info.project.name.includes('iphone') || info.project.name.includes('mobile')
  const sizes = mobile ? [[390, 844]] : [[1280, 720], [1440, 900], [1920, 1080], [820, 1180]]
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  for (const locale of ['en', 'de']) {
    await page.context().addCookies([{ name: 'leonety-locale', value: locale, url: page.url() }])
    for (const path of ['transactions', 'income', 'expenses']) {
      const dates = path === 'transactions' ? '?txFrom=2026-01-01&txTo=2026-01-31' : ''
      await page.goto('/app/' + path + dates)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      const first = page.locator('article.finance-list-grid').first()
      await expect(first).toBeVisible()
      await page.waitForLoadState('networkidle')
      const dismiss = page.locator('[data-pwa-installer] button').last()
      if (await dismiss.isVisible()) await dismiss.click()
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)))
        await page.screenshot({ path: info.outputPath(path + '-' + locale + '-' + width + '.png'),
          scale: 'css', animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + width).toBe(true)
        const toolbar = page.locator('main section').filter({ has: page.locator('input[type=search]') }).first()
        if (width >= 1280) expect.soft((await toolbar.boundingBox())?.height).toBeLessThanOrEqual(100)
        if (mobile && locale === 'en') {
          for (const name of ['Sort & group', 'Import & export', ...(path === 'expenses' ? ['Saved views'] : [])]) {
            await toolbar.getByRole('button', { name }).click()
            const menu = toolbar.getByRole('group', { name })
            await expect(menu).toBeVisible()
            expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
            await page.keyboard.press('Escape')
            await expect(menu).toBeHidden()
          }
        }
      }
    }
  }
})
