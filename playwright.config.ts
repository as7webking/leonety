import { defineConfig, devices } from '@playwright/test'

const target = process.env.E2E_TARGET
const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3177'
const supabaseURL = process.env.E2E_SUPABASE_URL
const testEmail = process.env.E2E_TEST_EMAIL
const testPassword = process.env.E2E_TEST_PASSWORD
const localHosts = new Set(['localhost', '127.0.0.1', '::1'])

function parseUrl(value: string | undefined, label: string) {
  if (!value) throw new Error(`${label} is required; see e2e/README.md`)
  try {
    return new URL(value)
  } catch {
    throw new Error(`${label} must be a valid absolute URL`)
  }
}

const appUrl = parseUrl(baseURL, 'E2E_BASE_URL')
const dbUrl = parseUrl(supabaseURL, 'E2E_SUPABASE_URL')

if (!testEmail || !testPassword) {
  throw new Error('E2E_TEST_EMAIL and E2E_TEST_PASSWORD must identify a synthetic test account')
}

if (target === 'local') {
  if (!localHosts.has(appUrl.hostname) || appUrl.protocol !== 'http:') {
    throw new Error('Local E2E may only target an HTTP loopback app URL')
  }
  if (!localHosts.has(dbUrl.hostname) || dbUrl.protocol !== 'http:') {
    throw new Error('Local E2E requires a local Supabase URL; remote databases are blocked')
  }
  if (appUrl.origin !== 'http://127.0.0.1:3177' || dbUrl.origin !== 'http://127.0.0.1:55321') {
    throw new Error('Local E2E requires the dedicated Leonety endpoints')
  }
  if (!process.env.E2E_SUPABASE_ANON_KEY) {
    throw new Error('E2E_SUPABASE_ANON_KEY is required for the local app server')
  }
} else if (target === 'staging') {
  const declaredStagingApp = parseUrl(process.env.E2E_STAGING_BASE_URL, 'E2E_STAGING_BASE_URL')
  const declaredStagingDb = parseUrl(process.env.E2E_STAGING_SUPABASE_URL, 'E2E_STAGING_SUPABASE_URL')
  const protectedProductionHosts = new Set(['leonety.app', 'www.leonety.app'])

  if (process.env.E2E_ALLOW_STAGING !== 'YES' || process.env.E2E_CONFIRM_ISOLATED_TARGET !== 'YES') {
    throw new Error('Staging E2E requires E2E_ALLOW_STAGING=YES and E2E_CONFIRM_ISOLATED_TARGET=YES')
  }
  if (appUrl.origin !== declaredStagingApp.origin || dbUrl.origin !== declaredStagingDb.origin) {
    throw new Error('Staging E2E URLs must exactly match the explicitly declared staging origins')
  }
  if (appUrl.protocol !== 'https:' || dbUrl.protocol !== 'https:') {
    throw new Error('Staging E2E requires HTTPS origins')
  }
  if (protectedProductionHosts.has(appUrl.hostname) || protectedProductionHosts.has(dbUrl.hostname)) {
    throw new Error('Production Leonety hosts are blocked for E2E')
  }
} else {
  throw new Error('Set E2E_TARGET=local or explicitly configure an isolated staging target')
}

const localSecretNames = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'GOOGLE_CONTACTS_CLIENT_SECRET',
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'RESEND_API_KEY',
  'AI_API_KEY',
  'OPENAI_API_KEY',
  'WEB_PUSH_VAPID_PRIVATE_KEY',
  'CRON_SECRET',
  'GOOGLE_MAPS_API_KEY',
  'LEONETY_CREDENTIAL_ENCRYPTION_KEY',
  'SHOPIFY_CLIENT_SECRET',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_MAILBOX_CLIENT_SECRET',
  'MICROSOFT_MAILBOX_CLIENT_SECRET',
  'META_APP_SECRET',
  'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  'WHATSAPP_VERIFY_TOKEN',
]
const blankLocalSecrets = Object.fromEntries(localSecretNames.map((name) => [name, '']))
// Next's dotenv loader must not fall back to the application's .env.local.

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: appUrl.origin,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit-desktop', use: { ...devices['Desktop Safari'] } },
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'] } },
    { name: 'webkit-iphone', use: { ...devices['iPhone 13'] } },
  ],
  webServer: target === 'local'
    ? {
        command: 'node scripts/start-local-e2e-server.mjs',
        url: appUrl.origin,
        reuseExistingServer: false,
        timeout: 120_000,
        env: {
          ...blankLocalSecrets,
          __NEXT_PROCESSED_ENV: 'true',
          NEXT_PUBLIC_SITE_URL: appUrl.origin,
          NEXT_PUBLIC_SUPABASE_URL: dbUrl.origin,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.E2E_SUPABASE_ANON_KEY!,
          SUPABASE_SERVICE_ROLE_KEY: target === 'local' ? process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? '' : '',
        },
      }
    : undefined,
})
