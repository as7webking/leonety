import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'

test('downloads PDF and Word invoices independently of Kassenbuch', async ({ page }, info) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true',
    'Requires local synthetic invoices with the addon unavailable')
  test.setTimeout(100_000)
  const cashRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/kassenbuch')) cashRequests.push(request.method())
  })
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(process.env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.goto('/app/invoices')
  const rows = page.locator('main tbody tr[aria-label]')
  await expect(rows.first()).toBeVisible()
  const number = await rows.first().getAttribute('aria-label')
  await page.evaluate((webkit) => {
    const observer = new MutationObserver(() => {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[aria-hidden=true]')
      if (!frame?.contentWindow) return
      const capture = () => {
        const pages = Array.from(frame.contentDocument!.images)
        document.body.dataset.printedPages = String(pages.filter(image => image.naturalWidth > 1000).length)
      }
      if (webkit) {
        const print = frame.contentWindow.print.bind(frame.contentWindow)
        frame.contentWindow.print = () => { capture(); print() }
      } else frame.contentWindow.addEventListener('beforeprint', capture)
      observer.disconnect()
    })
    observer.observe(document.body, { childList: true })
  }, info.project.name.startsWith('webkit'))
  await rows.first().locator('button[popovertarget]').click()
  await rows.first().getByRole('button', { name: 'Print', exact: true }).click()
  await page.getByRole('button', { name: 'PDF 1:1' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-printed-pages', '1', { timeout: 30000 })
  for (const batch of [false, true]) {
    if (batch) {
      await rows.first().getByRole('checkbox').check()
      await rows.nth(1).getByRole('checkbox').check()
    }
    for (const [label, ext, signature] of [['Word', '.docx', 'PK'], ['PDF', '.pdf', '%PDF-'], ['Word 1:1', '-1-1.docx', 'PK']]) {
      if (!batch) await rows.first().locator('button[popovertarget]').click()
      const area = batch ? page.locator('main') : rows.first()
      const pending = page.waitForEvent('download', { timeout: 30000 })
      await area.getByRole('button', { name: label, exact: true }).first().click()
      const download = await pending
      expect(download.suggestedFilename()).toBe((batch ? 'Invoices' : 'Invoice-' + number) + ext)
      const path = info.outputPath(download.suggestedFilename())
      await download.saveAs(path)
      const bytes = await readFile(path)
      expect(bytes.subarray(0, signature.length).toString()).toBe(signature)
      expect(bytes.length).toBeGreaterThan(1000)
    }
  }
  expect(cashRequests).toEqual([])
})

test('edits and deletes an unpaid saved invoice when Kassenbuch is inactive', async ({ page }) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_ALLOW_MUTATIONS !== 'YES'
    || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321'
    || process.env.E2E_TEST_EMAIL !== 'synthetic-e2e@example.invalid',
  'Requires dedicated synthetic accounts and a disabled addon')
  test.setTimeout(100_000)
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(process.env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  const db = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user } } = await db.auth.signInWithPassword({
    email: process.env.E2E_TEST_EMAIL!, password: process.env.E2E_TEST_PASSWORD!,
  })
  const { data: workspace } = await db.from('companies').select('id').eq('owner_id', user!.id)
    .eq('name', 'E2E Synthetic Workspace A').single().throwOnError()
  const addonId = 'kassenbuch-de'
  const activation = async () => {
    const { data } = await db.from('workspace_addon_activations').select('enabled')
      .eq('company_id', workspace.id).eq('addon_id', addonId).maybeSingle().throwOnError()
    return Boolean(data?.enabled)
  }
  const restore = await activation()
  test.skip(restore && process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true',
    'Enable the isolated local gate so the original activation can be restored')
  const toggle = async (enabled: boolean) => {
    const response = await page.request.patch('/api/addons', { data: { workspaceId: workspace.id, addonId, enabled } })
    expect(response.status()).toBe(200)
    expect(await activation()).toBe(enabled)
  }
  try {
    if (restore) await toggle(false)
    await page.goto('/app/invoices')

    const marker = 'e2e-' + crypto.randomUUID()
    await page.getByRole('button', { name: 'Create Invoice' }).click()
    const form = page.locator('main form').last()
    await form.locator('summary').filter({ hasText: 'Add new client' }).click()
    await form.getByPlaceholder('Name', { exact: true }).fill(marker)
    await form.getByRole('button', { name: 'Status', exact: true }).click()
    await page.getByRole('option', { name: /issued|sent/i }).click()
    await form.locator('summary').filter({ hasText: 'Sender' }).click()
    await form.getByLabel('Legal / business name').fill(marker)
    await form.locator('fieldset input[required]').last().fill(marker)
    await form.locator('fieldset input[type=number]').nth(1).fill('12.50')
    await form.locator('button[value="sent"]').click()
    const saved = page.locator('main tbody tr[aria-label]').filter({ hasText: marker })
    await saved.locator('button[popovertarget]').click()
    await saved.getByRole('button', { name: 'Edit', exact: true }).click()
    await form.locator('fieldset input[required]').last().fill(marker + '-changed')
    await form.locator('button[type=submit]').click()
    await expect(form).toHaveCount(0)
    await page.reload()
    await saved.locator('button[popovertarget]').click()
    await saved.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(form.locator('fieldset input[required]').last()).toHaveValue(marker + '-changed')
    await page.reload()
    await saved.locator('button[popovertarget]').click()
    await saved.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByText('Permanently delete this invoice?', { exact: false }).locator('..')
      .getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(saved).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Create Invoice' })).toBeVisible()
    await expect(saved).toHaveCount(0)
  } finally {
    if (restore) await toggle(true)
  }
})
