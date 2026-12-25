import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import sharp from 'sharp'

test.use({ video: 'off' })

// Capture on the reference revision first. Compare from a separate Playwright output directory.
test('finance changes stay within the finance screens', async ({ page }, info) => {
  const baseline = process.env.E2E_VISUAL_BASELINE_DIR
  const email = 'synthetic-e2e@example.invalid'
  const app = 'http://127.0.0.1:3177'
  test.skip(info.project.name !== 'chromium-desktop' || (!baseline && process.env.E2E_CAPTURE_SCOPED !== 'YES') ||
    process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' ||
    info.project.use.baseURL !== app || process.env.E2E_TEST_EMAIL !== email ||
    process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true')
  test.setTimeout(300000)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.context().addCookies([{ name: 'leonety-locale', value: 'en', url: app }])

  async function capture(name: string) {
    if (name !== 'landing') {
      await expect(sidebar).toContainText('E2E Synthetic Workspace A')
      await expect(page.locator('main').getByText('Loading...', { exact: true })).toHaveCount(0)
    }
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const file = name + '.png'
    const image = await page.screenshot({
      path: info.outputPath(file), animations: 'disabled', scale: 'css',
      style: 'nextjs-portal { display: none !important }',
    })
    if (!baseline) return
    const expected = await sharp(join(baseline, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const actual = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    expect.soft(actual.info, name).toEqual(expected.info)
    // Chromium can round a few antialiased corner channels differently between runs.
    let changed = 0
    let maxDelta = 0
    for (let i = 0; i < actual.data.length; i += 4) {
      let delta = 0
      for (let channel = i; channel < i + 4; channel++) {
        delta = Math.max(delta, Math.abs(actual.data[channel] - expected.data[channel]))
      }
      if (delta) changed++
      maxDelta = Math.max(maxDelta, delta)
    }
    expect.soft(maxDelta, name + ' largest channel difference').toBeLessThanOrEqual(2)
    const pixelCount = expected.info.width * expected.info.height
    expect.soft(changed / pixelCount, name + ' changed fraction').toBeLessThanOrEqual(0.0001)
  }

  const sidebar = page.locator('aside:visible').first()
  await page.goto('/')
  await expect(page.locator('h1').first()).toBeVisible()
  await capture('landing')
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await expect(sidebar).toContainText('E2E Synthetic Workspace A', { timeout: 45000 })
  await expect(sidebar.locator('a[href$="/kassenbuch"]')).toBeVisible()
  await capture('dashboard-sidebar')
  await sidebar.locator('button[aria-haspopup=listbox]').first().click()
  await expect(page.getByRole('option').nth(2)).toBeVisible()
  await capture('workspace-selector')
  await page.keyboard.press('Escape')
  await sidebar.getByRole('button').filter({ hasText: email }).click()
  const profile = sidebar.locator('a[href="/app/profile"]')
  await expect(profile).toBeVisible()
  await capture('profile-navigation')
  await profile.click()
  await page.waitForURL('**/app/profile', { timeout: 60000 })
  const security = page.getByText('Account & security', { exact: true }).first()
  await expect(security).toBeVisible()
  await expect(page.getByText('Current password', { exact: true }).first()).toBeVisible()
  await security.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await capture('account-security')

  for (const route of ['settings', 'clients', 'invoices', 'contracts', 'products', 'addons',
    'kassenbuch', 'expenses/incoming', 'transactions', 'income', 'expenses']) {
    await test.step(route, async () => {
      const api = route === 'kassenbuch' ? '/api/kassenbuch?' :
        route === 'expenses/incoming' ? '/api/incoming-e-invoices?' : null
      const response = api && page.waitForResponse(r => r.url().includes(api))
      const filters = route === 'transactions' ? '?txFrom=2026-01-01&txTo=2026-01-31' : ''
      const document = await page.goto('/app/' + route + filters, { timeout: 60000 })
      expect(document?.ok()).toBe(true)
      if (response) expect((await response).status()).toBe(200)
      await expect(page).toHaveURL(url => url.origin === app && url.pathname === '/app/' + route)
      await expect(page.locator('main').first()).toBeVisible()
      if (['transactions', 'income', 'expenses'].includes(route)) {
        await expect(page.locator('article.finance-list-grid').first()).toBeVisible()
      }
      await capture(route.replace('/', '-'))
    })
  }
})
