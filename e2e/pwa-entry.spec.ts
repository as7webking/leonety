import { expect, test } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'

const email = 'synthetic-e2e@example.invalid'
test.use({ trace: 'off', video: 'off' })
test.beforeEach(async ({ page }) => {
  test.skip(process.env.E2E_TARGET !== 'local' || process.env.E2E_SUPABASE_URL !== 'http://127.0.0.1:55321' ||
    process.env.E2E_TEST_EMAIL !== email)
  await page.context().addCookies([{ name: 'leonety-locale', value: 'en', url: 'http://127.0.0.1:3177' }])
})

test('ordinary browsers keep the public website and application manifest', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(page).toHaveURL(url => url.pathname === '/')
  const manifest = await page.locator('link[rel=manifest]').getAttribute('href')
  expect(await (await page.request.get(manifest!)).json()).toMatchObject({
    start_url: '/app', id: '/app', scope: '/', display: 'standalone',
  })
  for (const path of ['/pricing', '/privacy', '/terms', '/impressum', '/signup', '/reset-password']) {
    expect((await page.goto(path))?.ok()).toBe(true)
    await expect(page).toHaveURL(url => url.pathname === path)
  }
})

test('emulated standalone launch uses Supabase login, deep links and logout', async ({ page }, info) => {
  test.setTimeout(150000)
  await page.addInitScript(ios => {
    if (ios) Object.defineProperty(navigator, 'standalone', { value: true })
    else {
      const match = window.matchMedia.bind(window)
      window.matchMedia = query => query.includes('display-mode: standalone') ? match('all') : match(query)
    }
  }, info.project.name.includes('iphone'))
  const documents: string[] = []
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.push(new URL(request.url()).pathname)
    }
  })
  await page.goto('/app')
  await expect(page).toHaveURL(url => url.pathname === '/login' && url.searchParams.get('next') === '/app')
  expect(documents).not.toContain('/')
  await page.waitForLoadState('networkidle')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(process.env.E2E_TEST_PASSWORD!)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/app/dashboard')
  await page.goto('/app')
  await expect(page).toHaveURL(/\/app\/dashboard$/)
  await page.goto('/app/invoices')
  await expect(page).toHaveURL(/\/app\/invoices$/)
  await page.goto('/privacy')
  await expect(page.locator('article h1')).toBeVisible()
  await expect(page.locator('a[href="/#features"]')).toHaveCount(0)
  await page.locator('main a[href="/app"]').first().click()
  await page.waitForURL('**/app/dashboard')
  const mobile = /mobile|iphone/.test(info.project.name)
  if (mobile) await page.locator('header button').last().click()
  const shell = mobile ? page.getByRole('dialog') : page.locator('aside:visible').first()
  await shell.getByRole('button').filter({ hasText: email }).click()
  await shell.getByRole('button', { name: 'Logout' }).click()
  await page.waitForURL(/\/login/)
  await page.goto('/app')
  await expect(page).toHaveURL(/\/login\?/)
  expect(documents).not.toContain('/')
})

test('legacy iOS launch redirects only the bare root, not auth or provider returns', async ({ page }) => {
  test.setTimeout(90000)
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await page.goto('/', { waitUntil: 'commit' })
  await page.waitForURL(url => url.pathname === '/login' && url.searchParams.get('next') === '/app')
  await page.goto('/?return=synthetic')
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(page).toHaveURL(/\/\?return=synthetic$/)
  await page.goto('/auth/callback?error=access_denied')
  await expect(page).toHaveURL(url => url.pathname === '/login' && url.searchParams.get('error') === 'auth_provider_denied')
  await page.goto('/reset-password?mode=update')
  await expect(page).toHaveURL(/reset-password\?mode=update$/)
})

test('login redirect forwards refreshed local Supabase cookies', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  const origin = 'http://127.0.0.1:3177'
  const cookies = new Map<string, string>()
  const client = createServerClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
      setAll: entries => { for (const { name, value } of entries) cookies.set(name, value) },
    },
  })
  const { error } = await client.auth.signInWithPassword({ email, password: process.env.E2E_TEST_PASSWORD! })
  expect(error === null).toBe(true)
  // Force the SDK's refresh path without changing signed tokens or the local Auth server clock.
  const encoded = Array.from(cookies.values()).join('')
  expect(encoded.startsWith('base64-')).toBe(true)
  const session = JSON.parse(Buffer.from(encoded.slice(7), 'base64url').toString())
  session.expires_at = Math.floor(Date.now() / 1000) - 1
  const expired = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
  let offset = 0
  await page.context().addCookies(Array.from(cookies, ([name, value]) => {
    const start = offset
    offset += value.length
    return { name, value: expired.slice(start, offset), url: origin }
  }))
  const response = await page.request.get('/login', { maxRedirects: 0 })
  expect(response.status()).toBe(307)
  expect(new URL(response.headers().location, origin).href).toBe(origin + '/app/dashboard')
  const refreshed = (await page.context().cookies(origin)).filter(c => cookies.has(c.name))
  const updated = refreshed.sort((a, b) => a.name.localeCompare(b.name)).map(c => c.value).join('')
  expect(updated.startsWith('base64-')).toBe(true)
  const next = JSON.parse(Buffer.from(updated.slice(7), 'base64url').toString())
  expect(Boolean(next.refresh_token) && next.refresh_token !== session.refresh_token).toBe(true)
  expect(next.user.id === session.user.id && next.expires_at > Date.now() / 1000).toBe(true)
  await page.goto('/app')
  await expect(page).toHaveURL(/\/app\/dashboard$/)
})
