import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('downloads PDF and Word invoices independently of Kassenbuch', async ({ page }, info) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true',
    'Requires local synthetic invoices with the addon unavailable')
  test.setTimeout(100_000)
  const cashRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/kassenbuch')) cashRequests.push(request.method())
  })
  await page.goto('/login')
  await page.locator('input[name=email]').fill(process.env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.goto('/app/invoices')
  const rows = page.getByRole('article').filter({ has: page.getByRole('button', { name: 'Word', exact: true }) })
  await expect(rows.first()).toBeVisible()
  const number = await rows.first().getAttribute('aria-label')
  for (const batch of [false, true]) {
    if (batch) {
      await rows.first().getByRole('checkbox').check()
      await rows.nth(1).getByRole('checkbox').check()
    }
    for (const [label, ext, signature] of [['Word', 'docx', 'PK'], ['PDF', 'pdf', '%PDF-']]) {
      const area = batch ? page.locator('main') : rows.first()
      const pending = page.waitForEvent('download', { timeout: 30000 })
      await area.getByRole('button', { name: label, exact: true }).first().click()
      const download = await pending
      expect(download.suggestedFilename()).toBe((batch ? 'Invoices' : 'Invoice-' + number) + '.' + ext)
      const path = info.outputPath(download.suggestedFilename())
      await download.saveAs(path)
      const bytes = await readFile(path)
      expect(bytes.subarray(0, signature.length).toString()).toBe(signature)
      expect(bytes.length).toBeGreaterThan(1000)
    }
  }
  expect(cashRequests).toEqual([])
})
