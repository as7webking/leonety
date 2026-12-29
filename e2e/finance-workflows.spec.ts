import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'

const email = process.env.E2E_TEST_EMAIL!
const password = process.env.E2E_TEST_PASSWORD!
const mutationOptIn = process.env.E2E_TARGET === 'local' && process.env.E2E_ALLOW_MUTATIONS === 'YES'
const addButtonName = /add income|add expense|einnahme hinzufügen|ausgabe hinzufügen|добавить доход|добавить расход|gelir ekle|gider ekle|додати дохід|додати витрату|dodaj przychód|dodaj wydatek|ajouter un revenu|ajouter une dépense/i
const editActionName = /edit|bearbeiten|изменить|düzenle|редагувати|edytuj|modifier/i
const deleteActionName = /delete|löschen|удалить|sil|видалити|usuń|supprimer/i

test.describe('synthetic finance workflow', () => {
  test.skip(!mutationOptIn, 'Mutating browser workflows run only on explicitly opted-in local Supabase.')

  test('creates, edits, filters, selects, prints/exports and cleans up income and expense records', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Run one mutation workflow per isolated database.')

    test.setTimeout(300000)
    page.setDefaultTimeout(60000)
    const marker = `e2e-${crypto.randomUUID()}`
    const incomeTitle = `${marker}-income`
    const editedIncomeTitle = `${incomeTitle}-edited`
    const expenseTitle = `${marker}-expense`
    const editedExpenseTitle = `${expenseTitle}-edited`
    await page.addInitScript(() => {
      ;(window as Window & { __e2ePrintCalls?: number }).__e2ePrintCalls = 0
      window.print = () => {
        const state = window as Window & { __e2ePrintCalls?: number }
        state.__e2ePrintCalls = (state.__e2ePrintCalls ?? 0) + 1
      }
    })

    const signIn = async () => {
      await page.goto('/login')
      await page.waitForLoadState('networkidle')
      await page.locator('input[name="email"]').fill(email)
      await page.locator('input[name="password"]').fill(password)
      await page.locator('form button[type="submit"]').click()
      await page.waitForURL((url) => url.pathname === '/app/dashboard')
    }

    const createFinanceRecord = async (path: '/app/income' | '/app/expenses', title: string) => {
      await page.goto(path)
      await page.getByRole('button', { name: addButtonName }).first().click()
      const form = page.locator('main form').last()
      await form.locator('input[inputmode="decimal"]').fill('12.34')
      const clock = form.locator('input[type=time]')
      await expect(clock).toHaveValue('')
      await clock.fill('14:37:26')
      const titleInput = form.locator(path === '/app/income' ? 'input[list="income-title-suggestions"]' : 'input[list="expense-title-suggestions"]')
      await titleInput.fill(title)

      const category = form.locator('select').nth(1)
      const option = category.locator('option:enabled').first()
      await category.selectOption(await option.getAttribute('value') as string)
      await expect(category).not.toHaveValue('')

      await form.locator('button[type="submit"]').click()
      const row = page.locator('article.finance-list-grid').filter({ has: page.getByText(title, { exact: true }) })
      await expect(row).toBeVisible()
      await row.locator('button[aria-controls]').first().click()
      await expect(row.locator('[popover]:visible')).toContainText('14:37:26')
      await page.keyboard.press('Escape')
    }

    const actionsFor = (title: string) => page.locator('article.finance-list-grid')
      .filter({ has: page.getByText(title, { exact: true }) }).locator('button[popovertarget]')

    const deleteFinanceRecord = async (title: string) => {
      if (await actionsFor(title).count()) {
        await actionsFor(title).click()
        await page.locator('[popover]:visible').getByRole('button', { name: deleteActionName }).click()
        const dialog = page.getByRole('dialog')
        if (await dialog.isVisible().catch(() => false)) {
          await dialog.getByRole('button').last().click()
        }
        await expect(page.locator('article.finance-list-grid').getByText(title, { exact: true })).toHaveCount(0)
      }
    }

    await signIn()
    const checkLifecycle = process.env.LEONETY_KASSENBUCH_DE_NONPRODUCTION === 'true'
    const db = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    let workspaceId = ''
    const toggle = async (enabled: boolean) => {
      const submit = () => page.request.patch('/api/addons', {
        timeout: 60000,
        data: { workspaceId, addonId: 'kassenbuch-de', enabled },
      })
      const responses = await Promise.all([submit(), submit()])
      expect(responses.map(response => response.status())).toEqual([200, 200])
      const { data } = await db.from('workspace_addon_activations').select('addon_id')
        .eq('company_id', workspaceId).eq('enabled', true).throwOnError()
      expect(data).toEqual(enabled ? [{ addon_id: 'kassenbuch-de' }] : [])
    }
    const ledger = async () => (await db.from('cash_book_entries').select('*')
      .eq('company_id', workspaceId).order('id').throwOnError()).data
    let history: Awaited<ReturnType<typeof ledger>> = []
    let restore = false
    try {
      if (checkLifecycle) {
        expect(email).toBe('synthetic-e2e@example.invalid')
        expect(process.env.E2E_SUPABASE_URL).toBe('http://127.0.0.1:55321')
        const { data: { user } } = await db.auth.signInWithPassword({ email, password })
        const { data: company } = await db.from('companies').select('id').eq('owner_id', user!.id)
          .eq('name', 'E2E Synthetic Workspace A').single().throwOnError()
        workspaceId = company.id
        const { data } = await db.from('workspace_addon_activations').select('enabled')
          .eq('company_id', workspaceId).eq('addon_id', 'kassenbuch-de').single().throwOnError()
        // A previous interrupted run may have committed the deactivation.
        if (!data.enabled) {
          const retained = await ledger()
          await toggle(true)
          expect(await ledger()).toEqual(retained)
        }
        const catalog = await page.request.get('/api/addons?workspaceId=' + workspaceId, { timeout: 60000 })
        expect(catalog.ok()).toBe(true)
        const { activationUsage } = await catalog.json()
        if (activationUsage.limit === 1) {
          const { data: other } = await db.from('companies').select('id').eq('owner_id', user!.id)
            .eq('name', 'E2E Synthetic Workspace B').single().throwOnError()
          const denied = await page.request.patch('/api/addons', {
            data: { workspaceId: other.id, addonId: 'kassenbuch-de', enabled: true },
          })
          expect(denied.status()).toBe(409)
          expect(await denied.json()).toEqual({ error: 'addon_activation_limit_reached' })
        }
        history = await ledger()
        expect(history.length).toBeGreaterThan(0)
        restore = true
        await toggle(false)
        expect(await ledger()).toEqual(history)
        const denied = await page.request.post('/api/kassenbuch/entries', { data: {
          workspaceId, registerId: crypto.randomUUID(), kind: 'income', amountMinor: 1,
          description: marker, date: '2026-01-15', idempotencyKey: marker,
        } })
        expect(denied.status()).toBe(403)
        expect(await denied.json()).toEqual({ error: 'addon_disabled' })

        await page.goto('/app/addons/kassenbuch-de')
        await page.locator('main a[href="/kassenbuch"]').click()
        await expect(page.locator('aside a[href="/kassenbuch"]')).toHaveCount(0)
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: /Export complete register|Gesamtes Kassenbuch exportieren|Экспортировать всю кассу/i }).click()
        const csv = await download
        expect(csv.suggestedFilename()).toMatch(/\.csv$/i)
        expect(await csv.failure()).toBeNull()
      }
      await createFinanceRecord('/app/income', incomeTitle)

      const workspacePicker = page.locator('button[aria-haspopup="listbox"]:visible').first()
      const sourceWorkspace = (await workspacePicker.innerText()).trim()
      await workspacePicker.click()
      const workspaceOptions = page.getByRole('listbox').getByRole('option')
      expect(await workspaceOptions.count(), 'Synthetic account must have two workspaces').toBeGreaterThanOrEqual(3)
      let otherWorkspace = ''
      for (let index = 0; index < await workspaceOptions.count(); index += 1) {
        const option = workspaceOptions.nth(index)
        const name = (await option.innerText()).trim()
        if (name && name !== sourceWorkspace && !/add workspace|arbeitsbereich hinzufügen|добавить рабочее пространство/i.test(name)) {
          otherWorkspace = name
          await option.click()
          break
        }
      }
      expect(otherWorkspace, 'A second synthetic workspace must be available').not.toBe('')
      await expect(workspacePicker).toContainText(otherWorkspace)
      await expect(page.locator('article.finance-list-grid').getByText(incomeTitle, { exact: true })).toHaveCount(0)
      await page.locator('button[aria-haspopup="listbox"]:visible').first().click()
      await page.getByRole('listbox').getByRole('option', { name: sourceWorkspace, exact: true }).click()
      await expect(page.locator('article.finance-list-grid').getByText(incomeTitle, { exact: true })).toBeVisible()

      await actionsFor(incomeTitle).click()
      await page.locator('[popover]:visible').getByRole('button', { name: editActionName }).click()
      const editForm = page.locator('main form').last()
      await page.screenshot({ path: testInfo.outputPath('income-edit.png'), style: 'nextjs-portal {display:none!important}' })
      await expect(editForm.locator('input[type=time]')).toHaveValue('14:37:26')
      const created = await editForm.locator('time').getAttribute('datetime')
      expect(Date.parse(created!)).toBeGreaterThan(0)
      await editForm.locator('input[list="income-title-suggestions"]').fill(editedIncomeTitle)
      await editForm.locator('button[type="submit"]').click()
      await expect(page.locator('article.finance-list-grid').getByText(editedIncomeTitle, { exact: true })).toBeVisible()
      await actionsFor(editedIncomeTitle).click()
      await page.locator('[popover]:visible').getByRole('button', { name: editActionName }).click()
      await expect(editForm.locator('time')).toHaveCount(2)
      await expect(editForm.locator('time').first()).toHaveAttribute('datetime', created!)
      expect(Date.parse((await editForm.locator('time').last().getAttribute('datetime'))!)).toBeGreaterThanOrEqual(Date.parse(created!))
      await page.reload()
      await expect(actionsFor(editedIncomeTitle)).toHaveCount(1, { timeout: 30000 })

      const dateFilters = page.locator('main input[type="date"]')
      await dateFilters.nth(0).fill('2000-01-01')
      await dateFilters.nth(1).fill('2000-01-02')
      await expect(page.locator('article.finance-list-grid').getByText(editedIncomeTitle, { exact: true })).toHaveCount(0)
      await dateFilters.nth(0).fill('')
      await dateFilters.nth(1).fill('')
      await expect(page.locator('article.finance-list-grid').getByText(editedIncomeTitle, { exact: true })).toBeVisible()

      const sort = page.getByRole('button', { name: 'Sort & group' })
      await sort.click()
      await page.getByRole('group', { name: 'Sort & group' }).locator('button[aria-haspopup=listbox]').click()
      await page.getByRole('option', { name: 'Amount · high to low' }).click()
      await sort.click()
      const pageSize = page.locator('main nav select').first()
      await expect(pageSize.locator('option')).toHaveText(['10', '25', '50', '100'])
      await pageSize.selectOption('10')
      await expect(pageSize).toHaveValue('10')
      await pageSize.selectOption('25')

      const rowSelection = page.getByRole('checkbox', { name: new RegExp(editedIncomeTitle) })
      await rowSelection.check()
      await expect(page.locator('main span[aria-live=polite]').filter({ hasText: /1 selected|1 ausgewählt|выбрано: 1|1 seçildi|вибрано: 1|wybrano: 1|1 sélectionné/i })).toBeVisible()
      await page.getByRole('button', { name: /bulk edit|mass.*bearbeiten|массов.*измен|toplu düzenle|масов.*редаг|edycja zbiorcza|modification groupée/i }).click()
      const bulkDialog = page.getByRole('dialog')
      await bulkDialog.getByRole('checkbox').check()
      await bulkDialog.getByRole('textbox').fill(incomeTitle)
      const response = page.waitForResponse(r => r.url().endsWith('/api/income/bulk-title'))
      await bulkDialog.getByRole('button', { name: /update|aktualisieren|обновить|güncelle|оновити|aktualizuj|mettre à jour/i }).click()
      expect(await (await response).json()).toEqual({ updatedCount: 1 })
      await expect(bulkDialog).toHaveCount(0)
      await expect(page.locator('article.finance-list-grid').getByText(incomeTitle, { exact: true })).toBeVisible()

      const files = page.getByRole('button', { name: 'Import & export' })
      await files.click()
      const printButton = page.getByRole('button', { name: /print|drucken|печать|yazdır|друк|drukuj|imprimer/i }).first()
      await printButton.click()
      await expect(page.getByRole('dialog')).toContainText('Print includes all matching records')
      await page.keyboard.press('Escape')
      await page.getByRole('checkbox', { name: new RegExp(incomeTitle) }).check()
      await files.click()
      await printButton.click()
      await expect(page.getByRole('dialog')).toContainText('1 selected')
      await page.getByRole('dialog').getByRole('button', { name: 'Print' }).click()
      await expect.poll(() => page.evaluate(() => (window as Window & { __e2ePrintCalls?: number }).__e2ePrintCalls ?? 0)).toBe(1)

      await files.click()
      const exportButton = page.getByRole('button', { name: /export csv|csv exportieren|экспорт csv|csv dışa aktar|експорт csv|eksport csv|exporter csv/i })
      const downloadPromise = page.waitForEvent('download')
      await exportButton.click()
      await expect(page.getByRole('dialog')).toContainText('all records matching')
      await page.getByRole('dialog').getByRole('button', { name: /export csv/i }).click()
      const download = await downloadPromise
      expect(download.suggestedFilename()).toMatch(/incomes-.*\.csv/)

      await deleteFinanceRecord(incomeTitle)
      await createFinanceRecord('/app/expenses', expenseTitle)

      const savedViewButton = page.getByRole('button', { name: /save current view|aktuelle ansicht speichern|сохранить текущий вид|geçerli görünümü kaydet|зберегти поточне подання|zapisz bieżący widok|enregistrer la vue actuelle/i })
      await page.getByRole('button', { name: 'Saved views' }).click()
      await savedViewButton.click()
      const viewName = `${marker}-view`
      await page.locator('#expenses-saved-view-name').fill(viewName)
      await page.locator('main form').last().locator('button[type="submit"]').click()
      await expect(page.getByRole('group', { name: 'Saved views' }).locator('select')).toContainText(viewName)

      await page.goto('/app/transactions')
      await expect(page.locator('article.finance-list-grid').getByText(expenseTitle, { exact: true })).toBeVisible()
      await page.goto('/app/expenses')
      await actionsFor(expenseTitle).click()
      await page.locator('[popover]:visible').getByRole('button', { name: editActionName }).click()
      const expenseEditForm = page.locator('main form').last()
      await expect(expenseEditForm.locator('input[type=time]')).toHaveValue('14:37:26')
      await expect(expenseEditForm.locator('time')).toHaveCount(1)
      await expenseEditForm.locator('input[list="expense-title-suggestions"]').fill(editedExpenseTitle)
      const [expenseSaved] = await Promise.all([
        page.waitForResponse(response => response.request().method() === 'PATCH'
          && new URL(response.url()).pathname === '/rest/v1/expenses'),
        expenseEditForm.locator('button[type="submit"]').click(),
      ])
      expect(expenseSaved.ok()).toBe(true)
      await expect(page.locator('article.finance-list-grid').getByText(editedExpenseTitle, { exact: true })).toBeVisible()
      await deleteFinanceRecord(editedExpenseTitle)
      if (checkLifecycle) {
        await page.goto('/app/transactions?txSearch=' + marker)
        await expect(page.locator('[data-app-shell] > aside')).toContainText('E2E Synthetic Workspace A')
        await page.getByRole('button', { name: 'Add Transaction', exact: true }).first().click()
        const form = page.locator('main form').filter({ has: page.locator('input[inputmode=decimal]') })
        await form.locator('input[inputmode=decimal]').fill('43.21')
        await form.locator('input:not([type])[placeholder]').fill(incomeTitle)
        await form.locator('input:not([type])[required]').fill(marker)
        await form.locator('button[type=submit]').click()
        await expect(page.locator('article.finance-list-grid').filter({ hasText: incomeTitle })).toContainText('43.21')
        await page.goto('/app/income')
        await expect(actionsFor(incomeTitle)).toHaveCount(1)
        await deleteFinanceRecord(incomeTitle)
        expect(await ledger()).toEqual(history)
      }
    } finally {
      if (restore) {
        await toggle(true)
        expect(await ledger()).toEqual(history)
      }
      await page.goto('/app/income')
      await page.waitForLoadState('networkidle')
      await deleteFinanceRecord(editedIncomeTitle).catch(() => undefined)
      await deleteFinanceRecord(incomeTitle).catch(() => undefined)
      await page.goto('/app/expenses')
      await page.waitForLoadState('networkidle')
      await deleteFinanceRecord(editedExpenseTitle).catch(() => undefined)
      await deleteFinanceRecord(expenseTitle).catch(() => undefined)
    }
  })
})

