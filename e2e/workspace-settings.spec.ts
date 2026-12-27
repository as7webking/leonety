import { expect, test } from '@playwright/test'

test('workspace settings fit narrow screens and preserve workspace edits', async ({ page, baseURL }, info) => {
  const email = 'synthetic-e2e@example.invalid'
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' ||
    process.env.E2E_TEST_EMAIL !== email || baseURL !== 'http://127.0.0.1:3177')
  test.setTimeout(120000)
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.goto('/app/settings')
  const name = page.locator('main form input[required]').first()
  await expect(name).toHaveValue(/^E2E Synthetic Workspace [AB]$/)
  await page.waitForLoadState('networkidle')
  const workspace = page.locator('[aria-controls="settings-workspace"]')
  const services = page.locator('[aria-controls="settings-services"]')
  const original = await name.inputValue()
  const changed = original + ' (settings check)'
  await name.fill(changed)
  await services.click()
  await expect(page.locator('main a[href="/app/settings/mailbox"]')).toBeVisible()
  await workspace.press('Enter')
  await expect(name).toHaveValue(changed)
  await name.fill(original)
  await name.blur()
  const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true })
  if (await dismiss.isVisible()) await dismiss.click()
  await page.mouse.move(0, 0)
  const desktop = info.project.name === 'chromium-desktop'
  for (const [width, height] of desktop ? [[1440, 900], [768, 1024]] : [[390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.screenshot({ path: info.outputPath('settings-' + width + '.png'), scale: 'css', style: 'nextjs-portal {display:none!important}' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }

  const submit = page.locator('#settings-workspace button[type=submit]')
  await submit.click({ trial: true })
  if (!desktop || process.env.E2E_ALLOW_MUTATIONS !== 'YES') return
  const save = async (value: string) => {
    await name.fill(value)
    const result = page.waitForResponse(r => r.url() === baseURL + '/api/workspaces' && r.request().method() === 'PATCH')
    await submit.click()
    const response = await result
    expect(response.status()).toBe(200)
    expect((await response.json()).workspace.name).toBe(value)
    await expect(submit).toBeEnabled()
    await page.reload()
    await expect(name).toHaveValue(value)
  }
  try {
    await save(changed)
  } finally {
    await save(original)
  }
})
