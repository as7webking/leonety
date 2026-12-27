import { expect, test } from '@playwright/test'

test('finance drawers keep focus, values and actions accessible', async ({ page }, info) => {
  const email = 'synthetic-e2e@example.invalid'
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' ||
    process.env.E2E_TEST_EMAIL !== email)
  test.setTimeout(120000)
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await expect(page.locator('main h1')).toBeVisible()
  await page.waitForLoadState('networkidle')
  for (const path of ['transactions', 'income', 'expenses']) {
    await page.goto('/app/' + path)
    const opener = page.locator('[data-finance-header] button').first()
    await opener.focus()
    await opener.press('Enter')
    const drawer = page.locator('dialog[open]')
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('header button')).toBeFocused()
    const save = drawer.locator('button[type=submit]')
    await page.keyboard.press('Shift+Tab')
    await expect(save).toBeFocused()
    await expect(save).toBeInViewport({ ratio: 1 })
    expect(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientWidth === Math.min(innerWidth, 500))).toBe(true)
    await page.screenshot({ path: info.outputPath(path + '.png'), scale: 'css', style: 'nextjs-portal {display:none!important}' })
    if (path === 'transactions') {
      const amount = drawer.locator('input[inputmode=decimal]')
      await amount.fill('0')
      await drawer.locator('input:not([type])[required]').fill('Synthetic check')
      await save.click()
      await expect(drawer.getByRole('alert')).toBeVisible()
      await expect(amount).toHaveAttribute('aria-invalid', 'true')
      await expect(amount).toHaveAccessibleDescription(await drawer.getByRole('alert').innerText())
      await amount.fill('12')
      await expect(drawer.getByRole('alert')).toHaveCount(0)
      page.once('dialog', prompt => prompt.dismiss())
      await page.keyboard.press('Escape')
      await expect(amount).toHaveValue('12')
      page.once('dialog', prompt => prompt.accept())
    }
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(opener).toBeFocused()
  }
})
