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
    for (const path of ['settings', 'transactions', 'income', 'expenses']) {
      const dates = path === 'transactions' ? '?txFrom=2026-01-01&txTo=2026-01-31' : ''
      await page.goto('/app/' + path + dates)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      const first = page.locator(path === 'settings' ? 'main fieldset button[aria-pressed]' : 'article.finance-list-grid').first()
      await expect(first).toBeVisible()
      await page.waitForLoadState('networkidle')
      const dismiss = page.locator('[data-pwa-installer] button').last()
      if (await dismiss.isVisible()) await dismiss.click()
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)))
        await page.screenshot({ path: info.outputPath(path + '-' + locale + '-' + width + '.png'),
          fullPage: path === 'settings', scale: 'css', animations: 'disabled', style: 'nextjs-portal {display:none!important}' })
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + width).toBe(true)
        const controls = page.locator(path === 'settings' ? 'main :is(button,a,input,textarea)' : '[data-finance-header] :is(button,input,select)')
        expect.soft(await controls.evaluateAll(items => items.filter(el => {
          const box = el.getBoundingClientRect()
          return box.width && (box.left < -1 || box.right > innerWidth + 1)
        }).map(el => el.textContent)), path + locale + width).toEqual([])
        if (path === 'settings') continue
        const toolbar = page.locator('main section').filter({ has: page.locator('input[type=search]') }).first()
        if (width >= 1280) expect.soft((await toolbar.boundingBox())?.height).toBeLessThanOrEqual(100)
        if (mobile || width === 820 || width === 1280) {
          const triggers = toolbar.locator('button[aria-controls][aria-expanded]:not([aria-haspopup])')
          await expect(triggers).toHaveCount(path === 'expenses' ? 3 : 2)
          for (const button of await triggers.all()) {
            await button.click()
            const menu = toolbar.locator('[role=group]:visible').filter({ hasNot: page.locator('[aria-pressed]') }).last()
            await expect(menu).toBeVisible()
            await expect.soft(menu).toBeInViewport({ ratio: 0.99, timeout: 1000 })
            expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
            await page.keyboard.press('Escape')
            await expect(menu).toBeHidden()
          }
        }
      }
    }
  }
})
