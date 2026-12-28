import { expect, test } from '@playwright/test'

test('authenticated navigation fits desktop, tablet and phone screens', async ({ page }, info) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321',
    'Only capture synthetic local data')
  test.setTimeout(120000)
  const mobile = /mobile|iphone/.test(info.project.name)
  const sizes = mobile ? [[390, 844], [360, 740], [844, 390]] : [[1280, 720], [1440, 900], [1920, 1080], [820, 1180]]
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(process.env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard', { timeout: 60000 })
  await page.goto('/app/addons')
  await expect(page.locator('[data-app-shell] > aside button[aria-haspopup=listbox]').first()).toContainText('E2E Synthetic Workspace', { timeout: 20000 })
  await expect(page.locator('main').getByText('Buchhaltung DE', { exact: true }).first()).toBeVisible()
  await expect(page.locator('main section[aria-label]').first()).toBeVisible()
  const dismiss = page.locator('[data-pwa-installer] button').last()
  if (await dismiss.isVisible()) await dismiss.click()
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const drawer = width < 1280
    const navigation = drawer ? page.getByRole('dialog') : page.locator('[data-app-shell] > aside')
    const capture = async (suffix = '') => {
      if (process.env.SHELL_CAPTURE !== 'after') return
      await page.screenshot({ animations: 'disabled', scale: 'css', style: 'nextjs-portal { display: none !important }',
        path: 'test-results/shell/after-' + info.project.name + '-' + width + suffix + '.png' })
    }
    await page.evaluate(() => document.fonts.ready)
    if (drawer) {
      await capture()
      await page.locator('[data-app-shell] > header button').last().click()
    }
    await expect(navigation).toBeVisible()
    if (process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true' &&
        process.env.E2E_TEST_EMAIL === 'synthetic-e2e@example.invalid') {
      await expect(navigation.locator('a[href="/kassenbuch"]')).toContainText('Buchhaltung DE')
    }
    await expect(navigation.getByText(process.env.E2E_TEST_EMAIL!, { exact: true })).toBeVisible()
    const active = navigation.locator('a[aria-current=page]')
    await expect(active).toHaveAttribute('href', '/app/addons')
    await expect.poll(() => active.evaluate(el => {
      const item = el.getBoundingClientRect()
      const list = el.closest('nav')!.getBoundingClientRect()
      return item.top >= list.top && item.bottom <= list.bottom
    })).toBe(true)
    await capture(drawer ? '-drawer' : '')
    if (!drawer) {
      expect((await navigation.boundingBox())!.width).toBe(240)
      expect((await page.locator('main h1').first().boundingBox())!.x).toBeGreaterThan(240)
    }
    if (info.project.name.startsWith('webkit')) {
      await page.keyboard.press('ArrowDown')
      await active.focus()
    } else {
      await active.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
    }
    await expect(active).toBeFocused()
    await expect(active).toHaveCSS('outline-style', 'solid')
    const nav = navigation.locator('nav')
    const profile = navigation.locator('a[href="/app/profile"], button[aria-expanded]:not([aria-haspopup])').last()
    const before = await profile.boundingBox()
    await nav.evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }))
    expect(before!.y).toBeGreaterThan(0)
    expect(before!.y + before!.height).toBeLessThanOrEqual(height)
    expect(await profile.boundingBox()).toEqual(before)
    if (drawer) await page.keyboard.press('Escape')
    const launcher = page.locator('[data-app-shell] button[aria-haspopup=dialog]:not([aria-expanded]):visible')
    await launcher.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(launcher).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const footer = page.locator('[data-app-footer]')
    await expect(footer.locator('a')).toHaveCount(3)
    await expect(footer).toHaveCSS('position', 'static')
  }
})
