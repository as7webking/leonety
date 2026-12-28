import { expect, test } from '@playwright/test'

const email = process.env.E2E_TEST_EMAIL!
const password = process.env.E2E_TEST_PASSWORD!
const isMobileProject = (projectName: string) => projectName.includes('mobile') || projectName.includes('iphone')

async function openMobileDrawer(page: import('@playwright/test').Page) {
  const dialog = page.getByRole('dialog')
  if (await dialog.isVisible().catch(() => false)) return dialog

  await page.locator('header button').last().click()
  await expect(dialog).toBeVisible()
  return dialog
}

async function signIn(page: import('@playwright/test').Page) {
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('form button[type="submit"]').click()
  await page.waitForURL((url) => url.pathname === '/app/dashboard')
  await expect(page.locator('main')).toBeVisible()
}

async function navigateThroughApp(page: import('@playwright/test').Page, href: string, mobile: boolean) {
  if (mobile) {
    const dialog = await openMobileDrawer(page)
    await dialog.locator(`nav a[href="${href}"]`).click()
  } else {
    await page.locator(`a[href="${href}"]:visible`).first().click()
  }

  await page.waitForURL((url) => url.pathname === href)
  await expect(page.locator('main')).toBeVisible()
}

test('unauthenticated app routes return to the real login flow', async ({ page }) => {
  await page.goto('/app/dashboard')
  await expect(page).toHaveURL(/\/login(?:\?|$)/)
  await expect(page.locator('input[name="email"]')).toBeVisible()
  await expect(page.locator('input[name="password"]')).toBeVisible()
})

test('synthetic account can use workspace switching and core navigation', async ({ page }, testInfo) => {
  const mobile = isMobileProject(testInfo.project.name)
  await signIn(page)

  if (mobile) await openMobileDrawer(page)
  const workspaceSelect = page.locator('button[aria-haspopup="listbox"]:visible').first()
  await workspaceSelect.click()
  const workspaceOptions = page.getByRole('option')
  await expect(workspaceOptions.nth(2)).toBeVisible()
  const labels = await workspaceOptions.allInnerTexts()
  const business = labels.findIndex(label => label.endsWith('(business)'))
  expect(business, 'Core navigation requires a business workspace').toBeGreaterThanOrEqual(0)
  const other = business === 0 ? 1 : 0
  await workspaceOptions.nth(other).click()
  await expect(workspaceSelect).toContainText(labels[other])
  if (labels[other].endsWith('(personal)')) {
    await expect(page.locator('nav a[href="/app/clients"]')).toHaveCount(0)
  }
  await workspaceSelect.click()
  await workspaceOptions.nth(business).click()
  await expect(workspaceSelect).toContainText(labels[business])

  for (const href of [
    '/app/dashboard',
    '/app/income',
    '/app/expenses',
    '/app/transactions',
    '/app/clients',
    '/app/products',
    '/app/invoices',
    '/app/contracts',
    '/app/addons',
  ]) {
    await navigateThroughApp(page, href, mobile)
  }
})

test('finance filters and document routes expose their existing controls', async ({ page }) => {
  await signIn(page)

  for (const href of ['/app/income', '/app/expenses']) {
    await page.goto(href)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('main input[type="date"]')).toHaveCount(2)
  }

  await page.goto('/app/transactions')
  await expect(page.locator('main input[type="date"]')).toHaveCount(2)

  for (const href of ['/app/invoices', '/app/contracts', '/app/clients', '/app/products']) {
    await page.goto(href)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('main h1').first()).toBeVisible()
  }

  await page.goto('/app/addons')
  await expect(page.locator('main h1').first()).toBeVisible()
})

test('planned Kassenbuch stays unavailable unless explicitly enabled for non-production', async ({ page }) => {
  test.skip(process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true', 'The explicit local Kassenbuch runtime opt-in is enabled.')
  await signIn(page)

  await page.goto('/app/addons')
  await expect(page.getByRole('heading', { name: 'Buchhaltung DE' })).toBeVisible()
  await expect(page.getByRole('button', { name: /activate|aktivieren|активировать|etkinleştir|увімкнути|aktywuj|activer/i })).toHaveCount(0)
  await page.locator('main a[href="/app/addons/kassenbuch-de"]').click()
  await expect(page.locator('main h1')).toHaveText('Buchhaltung DE')
  await page.locator('main a[href="/docs/kassenbuch-de"]').click()
  await expect(page.getByRole('heading', { name: 'Buchhaltung DE', exact: true })).toBeVisible()

  const response = await page.goto('/app/kassenbuch')
  expect(response?.status()).toBe(404)

  const writeResponse = await page.request.post('/api/kassenbuch/entries', {
    data: {
      workspaceId: '00000000-0000-4000-8000-000000000001',
      registerId: '00000000-0000-4000-8000-000000000002',
      kind: 'income',
      date: '2026-01-01',
      amountMinor: 100,
      description: 'disabled-addon-probe',
      idempotencyKey: crypto.randomUUID(),
    },
  })
  expect(writeResponse.status()).toBe(404)
  await expect(writeResponse.json()).resolves.toMatchObject({ error: 'addon_unavailable' })
})
