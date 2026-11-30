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
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('form button[type="submit"]').click()
  await page.waitForURL((url) => url.pathname === '/app/dashboard')
  await expect(page.locator('main')).toBeVisible()
}

async function navigateThroughApp(page: import('@playwright/test').Page, href: string, mobile: boolean) {
  if (mobile) {
    const dialog = await openMobileDrawer(page)
    await dialog.locator(`a[href="${href}"]`).click()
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
  const optionCount = await workspaceOptions.count()
  expect(optionCount, 'Synthetic account must have at least two workspaces (plus Add workspace)').toBeGreaterThanOrEqual(3)
  const destinationWorkspace = (await workspaceOptions.nth(1).innerText()).trim()
  await workspaceOptions.nth(1).click()
  await expect(workspaceSelect).toContainText(destinationWorkspace)

  for (const href of [
    '/app/dashboard',
    '/app/income',
    '/app/expenses',
    '/app/transactions',
    '/app/addons',
  ]) {
    await navigateThroughApp(page, href, mobile)
  }
})
