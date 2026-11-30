import { expect, test } from '@playwright/test'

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
      const titleInput = form.locator(path === '/app/income' ? 'input[list="income-title-suggestions"]' : 'input[list="expense-title-suggestions"]')
      await titleInput.fill(title)

      await form.getByRole('button').first().click()
      const options = page.getByRole('option')
      const count = await options.count()
      let selected = false
      for (let index = 0; index < count; index += 1) {
        const option = options.nth(index)
        if (await option.isEnabled()) {
          await option.click()
          selected = true
          break
        }
      }
      expect(selected, 'Finance category selector should contain an enabled option').toBe(true)

      await form.locator('button[type="submit"]').click()
      await expect(page.getByText(title, { exact: true })).toBeVisible()
    }

    const deleteFinanceRecord = async (title: string) => {
      const deleteButton = page.getByRole('button', { name: new RegExp(`(?:${deleteActionName.source}).*${title}`, 'i') })
      if (await deleteButton.count()) {
        await deleteButton.first().click()
        const dialog = page.getByRole('dialog')
        if (await dialog.isVisible().catch(() => false)) {
          await dialog.getByRole('button').last().click()
        }
        await expect(page.getByText(title, { exact: true })).toHaveCount(0)
      }
    }

    await signIn()
    try {
      await createFinanceRecord('/app/income', incomeTitle)

      const editButton = page.getByRole('button', { name: new RegExp(`(?:${editActionName.source}).*${incomeTitle}`, 'i') })
      await editButton.first().click()
      const editForm = page.locator('main form').last()
      await editForm.locator('input[list="income-title-suggestions"]').fill(editedIncomeTitle)
      await editForm.locator('button[type="submit"]').click()
      await expect(page.getByText(editedIncomeTitle, { exact: true })).toBeVisible()

      const dateFilters = page.locator('main input[type="date"]')
      await dateFilters.nth(0).fill('2000-01-01')
      await dateFilters.nth(1).fill('2000-01-02')
      await expect(page.getByText(editedIncomeTitle, { exact: true })).toHaveCount(0)
      await dateFilters.nth(0).fill('')
      await dateFilters.nth(1).fill('')
      await expect(page.getByText(editedIncomeTitle, { exact: true })).toBeVisible()

      const rowSelection = page.getByRole('checkbox', { name: new RegExp(editedIncomeTitle) })
      await rowSelection.check()
      await expect(page.getByText(/1 selected|1 ausgewählt|выбрано: 1|1 seçildi|вибрано: 1|wybrano: 1|1 sélectionné/i)).toBeVisible()
      await rowSelection.uncheck()

      const printButton = page.getByRole('button', { name: /print|drucken|печать|yazdır|друк|drukuj|imprimer/i }).first()
      await printButton.click()
      await expect.poll(() => page.evaluate(() => (window as Window & { __e2ePrintCalls?: number }).__e2ePrintCalls ?? 0)).toBe(1)

      const exportButton = page.getByRole('button', { name: /export csv|csv exportieren|экспорт csv|csv dışa aktar|експорт csv|eksport csv|exporter csv/i })
      const downloadPromise = page.waitForEvent('download')
      await exportButton.click()
      const download = await downloadPromise
      expect(download.suggestedFilename()).toMatch(/incomes-.*\.csv/)

      await deleteFinanceRecord(editedIncomeTitle)
      await createFinanceRecord('/app/expenses', expenseTitle)

      const savedViewButton = page.getByRole('button', { name: /save current view|aktuelle ansicht speichern|сохранить текущий вид|geçerli görünümü kaydet|зберегти поточне подання|zapisz bieżący widok|enregistrer la vue actuelle/i })
      await savedViewButton.click()
      const viewName = `${marker}-view`
      await page.locator('#expenses-saved-view-name').fill(viewName)
      await page.locator('main form').last().locator('button[type="submit"]').click()
      await expect(page.locator('main select').first()).toContainText(viewName)

      await page.goto('/app/transactions')
      await expect(page.getByText(expenseTitle, { exact: true })).toBeVisible()
      await page.goto('/app/expenses')
      await page.getByRole('button', { name: new RegExp(`(?:${editActionName.source}).*${expenseTitle}`, 'i') }).first().click()
      const expenseEditForm = page.locator('main form').last()
      await expenseEditForm.locator('input[list="expense-title-suggestions"]').fill(editedExpenseTitle)
      await expenseEditForm.locator('button[type="submit"]').click()
      await expect(page.getByText(editedExpenseTitle, { exact: true })).toBeVisible()
      await deleteFinanceRecord(editedExpenseTitle)
    } finally {
      await page.goto('/app/income').catch(() => undefined)
      await deleteFinanceRecord(editedIncomeTitle).catch(() => undefined)
      await deleteFinanceRecord(incomeTitle).catch(() => undefined)
      await page.goto('/app/expenses').catch(() => undefined)
      await deleteFinanceRecord(editedExpenseTitle).catch(() => undefined)
      await deleteFinanceRecord(expenseTitle).catch(() => undefined)
    }
  })
})

