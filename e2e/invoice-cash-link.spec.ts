import { expect, test } from '@playwright/test'

// Use a fresh paid synthetic invoice with one unlinked EUR cash allocation.
const invoice = process.env.E2E_CASH_INVOICE_ID
const register = process.env.E2E_CASH_REGISTER_ID

test('links a confirmed cash payment once and navigates both ways', async ({ page }) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_ALLOW_MUTATIONS !== 'YES'
    || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321'
    || process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true' || !invoice || !register,
  'Requires dedicated synthetic cash fixtures and opt-in')
  await page.goto('/login')
  await page.locator('input[name=email]').fill(process.env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.goto('/app/invoices?invoiceId=' + invoice)
  const panel = page.locator('section').filter({ has: page.locator('strong', { hasText: 'Buchhaltung DE' }) }).last()
  const link = panel.locator('a[href^="/kassenbuch?"]')
  await panel.locator('select').or(link).first().waitFor()
  if (await link.count() === 0) {
    await expect(panel.getByRole('button')).toBeDisabled()
    await panel.locator('select').selectOption(register!)
    page.once('dialog', dialog => dialog.dismiss())
    await panel.getByRole('button').click()
    await expect(panel.getByRole('button')).toBeEnabled()
    page.once('dialog', dialog => dialog.accept())
    await panel.getByRole('button').click()
    await expect(link).toBeVisible()
    await page.goto('/app/invoices?invoiceId=' + invoice)
  }
  await expect(link).toHaveAttribute('href', new RegExp('registerId=' + register))
  await link.click()
  const back = page.locator('a[href="/app/invoices?invoiceId=' + invoice + '"]')
  await expect(back).toBeVisible()
  const dismiss = page.locator('[data-pwa-installer] button').last()
  if (await dismiss.isVisible()) await dismiss.click()
  await back.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }))
  await back.click()
  await expect(link).toBeVisible()
})
