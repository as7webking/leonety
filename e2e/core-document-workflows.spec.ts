import { expect, test } from '@playwright/test'

declare global {
  interface Window {
    __e2ePrintCalls: number
  }
}

const email = process.env.E2E_TEST_EMAIL!
const password = process.env.E2E_TEST_PASSWORD!
const localMutationOptIn = process.env.E2E_TARGET === 'local' && process.env.E2E_ALLOW_MUTATIONS === 'YES'
const desktopOnly = (projectName: string) => projectName === 'chromium-desktop'

async function signIn(page: import('@playwright/test').Page) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('form button[type="submit"]').click()
  await page.waitForURL((url) => url.pathname === '/app/dashboard')
}

test.describe('isolated core business workflows', () => {
  test.skip(!localMutationOptIn, 'Business-record mutations run only on explicitly opted-in local Supabase.')

  test('creates and archives synthetic clients and products through existing workflows', async ({ page }, testInfo) => {
    test.skip(!desktopOnly(testInfo.project.name), 'Run one mutation workflow per disposable local database.')
    page.on('dialog', (dialog) => dialog.accept())
    const marker = `e2e-${crypto.randomUUID()}`
    const clientName = `${marker}-client`
    const productName = `${marker}-product`

    await signIn(page)
    try {
      await page.goto('/app/clients/new')
      const clientForm = page.locator('main form').last()
      await clientForm.locator('input[required]').first().fill(clientName)
      await clientForm.locator('input[type="email"]').fill(`${marker}@example.invalid`)
      await clientForm.locator('button[type="submit"]').click()
      await expect(page.getByText(clientName, { exact: true })).toBeVisible()
      await page.reload()
      await expect(page.getByText(clientName, { exact: true })).toBeVisible()

      await page.goto('/app/products/new')
      const productForm = page.locator('main form').last()
      await productForm.locator('input[required]').first().fill(productName)
      await productForm.locator('input[type="number"]').nth(1).fill('19.95')
      await productForm.locator('button[type="submit"]').click()
      await expect(page.getByRole('status')).toContainText(/created|erstellt|создан|oluştur|створено|utworz|créé/i)

      await page.goto('/app/products')
      await page.getByRole('textbox', { name: /search|suchen|поиск|ara|пошук|szukaj|rechercher/i }).first().fill(productName)
      await expect(page.getByText(productName, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: /archive|archiv|архив|arşiv|архів|archiwiz|archiver/i }).first().click()
      await expect(page.getByText(productName, { exact: true })).toBeVisible()

      await page.goto('/app/clients')
      await page.getByRole('textbox', { name: /search|suchen|поиск|ara|пошук|szukaj|rechercher/i }).fill(clientName)
      await expect(page.getByText(clientName, { exact: true }).filter({ visible: true })).toBeVisible()
      await page.locator('main button[popovertarget]:visible').and(page.getByRole('button', { name: new RegExp(clientName) })).click()
      await page.getByRole('button', { name: /archive|archiv|архив|arşiv|архів|archiwiz|archiver/i }).first().click()
      await page.getByRole('button', { name: /inactive|inaktiv|неактив|etkin değil|nieaktywn|inactif/i }).click()
      await expect(page.getByText(clientName, { exact: true }).filter({ visible: true })).toBeVisible()
    } finally {
      await page.goto('/app/products').catch(() => undefined)
      const productSearch = page.getByRole('textbox', { name: /search|suchen|поиск|ara|пошук|szukaj|rechercher/i }).first()
      if (await productSearch.count()) {
        await productSearch.fill(productName)
        const archive = page.getByRole('button', { name: /archive|archiv|архив|arşiv|архів|archiwiz|archiver/i }).first()
        if (await archive.count()) await archive.click()
      }
      await page.goto('/app/clients').catch(() => undefined)
      const clientSearch = page.getByRole('textbox', { name: /search|suchen|поиск|ara|пошук|szukaj|rechercher/i }).first()
      if (await clientSearch.count()) {
        await clientSearch.fill(clientName)
        const actions = page.locator('main button[popovertarget]:visible').and(page.getByRole('button', { name: new RegExp(clientName) }))
        if (await actions.count()) await actions.click()
        const archive = page.getByRole('button', { name: /archive|archiv|архив|arşiv|архів|archiwiz|archiver/i }).first()
        if (await archive.count()) await archive.click()
      }
    }
  })

  test('edits a draft invoice and verifies the applicable content controls after issuance', async ({ page }, testInfo) => {
    test.skip(!desktopOnly(testInfo.project.name), 'Run irreversible document lifecycle once per disposable local database.')
    const marker = `e2e-${crypto.randomUUID()}`
    const clientName = `${marker}-invoice-client`
    const firstItem = `${marker}-draft-item`
    const issuedItem = `${marker}-issued-item`
    await signIn(page)
    const addonResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/addons' && response.request().method() === 'GET' && response.ok())
    await page.goto('/app/invoices')
    const { activations } = await (await addonResponse).json()
    const cash = activations.find((item: { addonId: string }) => item.addonId === 'kassenbuch-de')
    expect(typeof cash?.enabled).toBe('boolean')
    await page.getByRole('button', { name: /create invoice|add invoice|rechnung hinzufügen|добавить счёт|fatura ekle|додати рахунок|dodaj fakturę|ajouter une facture/i }).click()

    let form = page.locator('main form').last()
    await form.locator('summary').filter({ hasText: 'Add new client' }).click()
    await form.getByPlaceholder('Name', { exact: true }).fill(clientName)
    await form.getByRole('button', { name: 'Status', exact: true }).click()
    await page.getByRole('option', { name: 'Draft', exact: true }).click()
    await form.locator('summary').filter({ hasText: 'Sender' }).click()
    await form.getByLabel('Legal / business name').fill(marker)
    await form.locator('fieldset input[required]').last().fill(firstItem)
    await form.locator('fieldset input[type="number"]').nth(1).fill('12.50')
    const invoiceNumber = await form.locator('label').filter({ hasText: /invoice number|rechnungsnummer|номер счёта|fatura numarası|numer faktury|numéro de facture/i }).locator('input').inputValue()
    await form.locator('button[value="draft"]').click()
    await expect(page.getByText(invoiceNumber, { exact: true })).toBeVisible()

    await expect(form).toHaveCount(0)
    await page.locator('main tbody tr[aria-label]').filter({ hasText: invoiceNumber }).getByRole('button', { name: 'Open', exact: true }).click()
    form = page.locator('main form').last()
    await form.locator('fieldset input[required]').last().fill(issuedItem)
    await form.locator('summary').filter({ hasText: 'Recipient' }).click()
    await form.getByLabel('City', { exact: true }).last().fill('Bonn')
    let changes = ''
    page.once('dialog', async dialog => {
      changes = dialog.message()
      await dialog.dismiss()
    })
    await form.getByRole('button', { name: 'Refresh from records' }).click()
    await expect.poll(() => changes).toContain('Recipient: City')
    expect(changes).toContain('Sender: Legal / business name')
    await expect(form.getByLabel('City', { exact: true }).last()).toHaveValue('Bonn')
    page.once('dialog', dialog => dialog.accept())
    await form.getByRole('button', { name: 'Refresh from records' }).click()
    await expect(form.getByLabel('City', { exact: true }).last()).toHaveValue('')
    await form.getByLabel('City', { exact: true }).last().fill('Berlin')
    await form.locator('summary').filter({ hasText: 'Sender' }).click()
    await form.getByLabel('Legal / business name').fill(marker)
    await form.locator('button[value="draft"]').click()
    await expect(form).toHaveCount(0)
    await page.reload()

    await expect(form).toHaveCount(0)
    await page.locator('main tbody tr[aria-label]').filter({ hasText: invoiceNumber }).getByRole('button', { name: 'Open', exact: true }).click()
    form = page.locator('main form').last()
    const statusSelect = form.getByRole('button', { name: 'Status', exact: true })
    await expect(form.locator('fieldset input[required]').last()).toHaveValue(issuedItem)
    await expect(form.locator('summary').filter({ hasText: 'Sender' })).toContainText(marker)
    await expect(form.getByLabel('City', { exact: true }).last()).toHaveValue('Berlin')
    await statusSelect.click()
    await page.getByRole('option', { name: /issued|sent|gesendet|отправлен|gönderildi|wysłan|envoyée/i }).click()
    await form.locator('button[value="sent"]').click()

    await expect(page.getByText(invoiceNumber, { exact: true })).toBeVisible()
    await expect(form).toHaveCount(0)
    // The dedicated inactive scenario exercises actual saved invoice changes.
    if (!cash.enabled) {
      const actions = page.locator('main tbody tr[aria-label]').filter({ hasText: invoiceNumber }).locator('button[popovertarget]')
      await actions.click()
      await expect(page.locator('main tbody tr[aria-label]').filter({ hasText: invoiceNumber })
        .getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await page.locator('main tbody tr[aria-label]').filter({ hasText: invoiceNumber }).getByRole('button', { name: 'Open', exact: true }).click()
      await expect(form.locator('fieldset input[required]').last()).toBeEnabled()
      return
    }
    await page.locator('main tbody tr[aria-label]').filter({ hasText: invoiceNumber }).getByRole('button', { name: 'Open', exact: true }).click()
    form = page.locator('main form').last()
    await expect(page.getByRole('status').filter({ hasText: /issued/i })).toContainText(/issued|read.only|nicht bearbeitbar|только для чтения|salt okunur|tylko do odczytu|lecture seule/i)
    await expect(form.locator('fieldset input[required]').last()).toBeDisabled()
    await expect(form.locator('summary').filter({ hasText: /Sender|Recipient|Add new client/i })).toHaveCount(0)
    await expect(form.locator('input[required]').first()).toBeDisabled()
  })

  test('edits a draft contract, finalizes it, creates a new version and prints the finalized snapshot', async ({ page }, testInfo) => {
    test.skip(!desktopOnly(testInfo.project.name), 'Run irreversible document lifecycle once per disposable local database.')
    const marker = `e2e-${crypto.randomUUID()}`
    const draftTitle = `${marker}-contract-draft`
    const editedTitle = `${marker}-contract-final`
    await page.addInitScript(() => {
      window.__e2ePrintCalls = 0
      window.print = () => { window.__e2ePrintCalls += 1 }
    })
    await signIn(page)

    await page.goto('/app/contracts')
    await page.locator('main a[href="/app/contracts?mode=create"]').click()
    const titleInput = page.locator('main label').filter({ hasText: /contract title|vertragsname|название договора|sözleşme başlığı|nazwa umowy|titre du contrat/i }).getByRole('textbox')
    await titleInput.fill(draftTitle)
    const savedContract = () => page.waitForResponse(response =>
      new URL(response.url()).pathname === '/rest/v1/contracts' &&
      ['POST', 'PATCH'].includes(response.request().method()) && response.ok())
    const created = savedContract()
    await page.getByRole('button', { name: /save draft|entwurf speichern|сохранить черновик|taslağı kaydet|zapisz szkic|enregistrer le brouillon/i }).click()
    await created
    await expect(page.getByRole('heading', { name: draftTitle, exact: true }).first()).toBeVisible()

    await page.getByRole('link', { name: /saved contracts|gespeicherte verträge|сохранённые договоры|kaydedilen sözleşmeler|zapisane umowy|contrats enregistrés/i }).click()
    const draftRow = page.locator('main tbody tr').filter({ hasText: draftTitle })
    await expect(draftRow).toBeVisible()
    await draftRow.locator('button[popovertarget]').click()
    await draftRow.getByRole('button', { name: /edit|bearbeiten|изменить|düzenle|редагувати|edytuj|modifier/i }).click()
    await page.locator('main label').filter({ hasText: /contract title|vertragsname|название договора|sözleşme başlığı|nazwa umowy|titre du contrat/i }).getByRole('textbox').fill(editedTitle)
    const updated = savedContract()
    await page.getByRole('button', { name: /save draft|entwurf speichern|сохранить черновик|taslağı kaydet|zapisz szkic|enregistrer le brouillon/i }).click()
    await updated
    await expect(draftRow).toHaveCount(0)
    const editedRow = page.locator('main tbody tr').filter({ hasText: editedTitle })
    await expect(editedRow).toBeVisible()

    await page.getByRole('button', { name: /finalize|abschließen|завершить|sonlandır|finalize|finaliser/i }).click()
    await expect(editedRow.getByText(/finalized|abgeschlossen|завершен|sonlandırıldı|sfinalizowan|finalisé/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /new version|neue version|новая версия|yeni sürüm|nowa wersja|nouvelle version/i })).toBeVisible()

    await page.getByRole('button', { name: /export pdf|pdf exportieren|экспорт pdf|pdf dışa aktar|eksportuj pdf|exporter pdf/i }).click()
    await expect.poll(() => page.evaluate(() => document.querySelectorAll('.print-area').length)).toBeGreaterThan(0)
    await expect.poll(() => page.evaluate(() => window.__e2ePrintCalls)).toBe(1)
    await page.getByRole('button', { name: /new version|neue version|новая версия|yeni sürüm|nowa wersja|nouvelle version/i }).click()
    await expect(page.locator('main label').filter({ hasText: /contract title|vertragsname|название договора|sözleşme başlığı|nazwa umowy|titre du contrat/i }).getByRole('textbox')).toHaveValue(new RegExp(`${editedTitle}.*`))
  })
})
