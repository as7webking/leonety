import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { countCashDenominations } from '../src/lib/cash-book-denominations'

test('Buchhaltung release: committed EUR ledger and historical access', async ({ page }, info) => {
  const env = process.env
  test.skip(env.E2E_TARGET !== 'local'
    || env.E2E_ALLOW_MUTATIONS !== 'YES' || (env.E2E_CASH_RELEASE !== 'YES' && env.LEONETY_KASSENBUCH_DE_NONPRODUCTION !== 'true')
    || env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' || env.E2E_BASE_URL !== 'http://127.0.0.1:3177'
    || env.E2E_TEST_EMAIL !== 'synthetic-e2e@example.invalid', 'Dedicated local stack only')
  test.setTimeout(360000)
  page.setDefaultTimeout(60000)
  const db = createClient(env.E2E_SUPABASE_URL!, env.E2E_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user } } = await db.auth.signInWithPassword({ email: env.E2E_TEST_EMAIL!, password: env.E2E_TEST_PASSWORD! })
  const { data: company } = await db.from('companies').select('id').eq('owner_id', user!.id)
    .eq('name', 'E2E Synthetic Workspace A').single().throwOnError()
  const workspaceId = company.id
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(env.E2E_TEST_EMAIL!)
  await page.locator('input[name=password]').fill(env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard', { timeout: 60000 })
  const navigation = page.locator('a[href$="/kassenbuch"]:visible')
  if (info.project.name === 'chromium-desktop') {
    await page.goto('/app/addons')
    await expect(navigation.first()).toBeVisible({ timeout: 30000 })
  }
  const post = async (path: string, data: object) => {
    const res = await page.request.post('/api/kassenbuch/' + path, { timeout: 60000, data: { workspaceId, ...data } })
    const body = await res.json()
    expect(res.status(), path + ': ' + body.error).toBe(201)
    return body
  }
  const date = '2026-01-31'
  const tag = 'E2E-' + crypto.randomUUID().slice(0, 10)
  const { registerId } = await post('registers', { name: tag, currency: 'EUR' })
  const balance = async (id = registerId) => {
    const { data } = await db.rpc('cash_book_get_register_balances_v1', { p_company_id: workspaceId }).throwOnError()
    return Number(data.find((r: { register_id: string }) => r.register_id === id).closing_balance_minor)
  }
  const entry = (kind: string, amountMinor: number, id = registerId) => post('entries', {
    registerId: id, date, kind, amountMinor, openingConfirmed: kind === 'opening', description: tag + kind, idempotencyKey: tag + kind,
  })
  await entry('opening', 50000)
  expect(await balance()).toBe(50000)
  const [income, retry] = await Promise.all([entry('income', 25000), entry('income', 25000)])
  expect(income.entryId).toBe(retry.entryId)
  const { entryId } = await entry('expense', 4500)
  expect(await balance()).toBe(70500)
  const reversal = { registerId, originalEntryId: entryId, date, reason: tag, reverseOnly: true, idempotencyKey: tag }
  const first = await post('corrections', reversal)
  expect((await post('corrections', reversal)).correction).toEqual(first.correction)
  await page.goto('/app/kassenbuch')
  await page.reload()
  expect(await balance()).toBe(75000)
  const records = async () => (await db.from('cash_book_entries').select('*').eq('register_id', registerId).order('id').throwOnError()).data
  const rows = await records()
  expect(rows).toHaveLength(4)
  expect(rows).toContainEqual(expect.objectContaining({ id: entryId, entry_kind: 'expense' }))
  expect(rows).toContainEqual(expect.objectContaining({ reverses_entry_id: entryId }))
  const selector = page.getByRole('combobox', { name: /^Select a register/ })
  await selector.selectOption(registerId)
  const exportButton = page.getByRole('button', { name: 'Export complete register' })
  await expect(exportButton).toBeEnabled({ timeout: 40000 })
  await page.screenshot({ path: info.outputPath('register.png') })
  const download = page.waitForEvent('download')
  await exportButton.click()
  const csv = await download
  expect(csv.suggestedFilename()).toMatch(/\.csv$/)
  const { readFile } = await import('node:fs/promises')
  const activeCsv = await readFile(await csv.path(), 'utf8')
  expect(activeCsv).toContain(tag + 'expense')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.print-kassenbuch')).toContainText(tag)
  if (info.project.name === 'chromium-desktop') {
    const pdf = await page.pdf({ format: 'A4', path: info.outputPath('cash.pdf') })
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  }
  await page.emulateMedia({ media: 'screen' })
  if (info.project.name === 'chromium-desktop') {
    const activate = async (enabled: boolean) => {
      const response = await page.request.patch('/api/addons', {
        data: { workspaceId, addonId: 'kassenbuch-de', enabled },
      })
      expect(response.status()).toBe(200)
    }
    try {
      await activate(false)
      await page.reload()
      await selector.selectOption(registerId)
      await expect(navigation).toHaveCount(0)
      await expect(exportButton).toBeEnabled()
      const historical = page.waitForEvent('download')
      await exportButton.click()
      expect(await readFile(await (await historical).path(), 'utf8')).toBe(activeCsv)
    } finally {
      await activate(true)
    }
    expect(await records()).toEqual(rows)
    expect(await balance()).toBe(75000)
  }
  const { registerId: other } = await post('registers', { name: tag + '-second', currency: 'EUR' })
  await entry('opening', 0, other)
  await post('transfers', { sourceRegisterId: registerId, destinationRegisterId: other, date,
    amountMinor: 5000, description: tag, receiptReference: tag, idempotencyKey: tag })
  expect(await balance()).toBe(70000)
  expect(await balance(other)).toBe(5000)
  const { reconciliationId } = await post('reconciliations', { registerId, countDate: date, countedBalanceMinor: 70000,
    denominationSnapshot: countCashDenominations('EUR', { '10000': '7' }).snapshot, idempotencyKey: tag })
  await post('periods', { registerId, periodType: 'daily', periodStart: date, periodEnd: date, reconciliationId, idempotencyKey: tag })
  const closed = await page.request.post('/api/kassenbuch/entries', { timeout: 60000, data: {
    workspaceId, registerId, date, kind: 'income', amountMinor: 100, description: tag, idempotencyKey: crypto.randomUUID(),
  } })
  expect([409, 422]).toContain(closed.status())
  const file = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const uploaded = await page.request.post('/api/kassenbuch/receipts', { timeout: 60000, multipart: {
    workspaceId, registerId: other, entryId: (await db.from('cash_book_entries').select('id').eq('register_id', other)
      .not('transfer_id', 'is', null).single().throwOnError()).data.id,
    idempotencyKey: tag, receiptDate: date, receiptDescription: tag, file: { name: 'test.png', mimeType: 'image/png', buffer: file },
  } })
  const attachment = await uploaded.json()
  expect(uploaded.status(), attachment.error).toBe(201)
  const receipt = await page.request.get('/api/kassenbuch/receipts/' + attachment.receiptId + '?workspaceId=' + workspaceId, { maxRedirects: 0, timeout: 60000 })
  const url = new URL(receipt.headers().location)
  expect(url.origin).toBe(env.E2E_SUPABASE_URL)
  const bytes = await (await page.request.get(url.href)).body()
  expect(bytes.equals(file)).toBe(true)
  await post('periods', { registerId: other, periodType: 'monthly', periodStart: '2026-01-01', periodEnd: date,
    idempotencyKey: tag + '-monthly' })
})
