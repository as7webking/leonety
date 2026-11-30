# Browser E2E

Playwright smoke tests cover the existing login flow, dashboard, responsive navigation,
workspace switching, Income, Expenses, Transactions and the addon catalog. They do not
create or edit business records. Each test uses a fresh browser context; no storage state,
password or authentication token is written to the repository.

## Local isolated setup

1. Use a disposable local Supabase project (`supabase start`). Do not reuse `.env.local`
   credentials as E2E credentials. The Playwright web server overrides the app's Supabase
   URL/key with the explicit `E2E_*` values and blanks the service-role key.
2. Create one synthetic test account and at least two synthetic workspaces in that local
   project. Do not use a real customer account. This smoke suite creates no ledger or
   financial rows, so no business-record seed is needed.
3. Set the required environment variables in the shell that will run Playwright:

   ```sh
   export E2E_TARGET=local
   export E2E_BASE_URL=http://127.0.0.1:3177
   export E2E_SUPABASE_URL=http://127.0.0.1:54321
   export E2E_SUPABASE_ANON_KEY='the local anon key'
   export E2E_TEST_EMAIL='synthetic-e2e@example.invalid'
   export E2E_TEST_PASSWORD='a unique local-only password'
   ```

4. Install browser binaries once, then run:

   ```sh
   npm run test:e2e:install
   npm run test:e2e
   ```

The runner starts Next.js on the configured loopback origin and refuses to reuse an
already-running server. It refuses remote Supabase URLs in local mode.

## Isolated staging

Staging is opt-in and must use a dedicated non-production deployment and Supabase project
with only synthetic accounts. Set `E2E_TARGET=staging`, `E2E_ALLOW_STAGING=YES`,
`E2E_CONFIRM_ISOLATED_TARGET=YES`, and set `E2E_BASE_URL` / `E2E_SUPABASE_URL` to the
same origins as `E2E_STAGING_BASE_URL` / `E2E_STAGING_SUPABASE_URL`. Both staging origins
must use HTTPS. Verify the deployed staging app itself points to that isolated Supabase
project before running; the browser runner cannot inspect deployment secrets. Production
hosts are rejected, and this suite contains no business-data mutation tests.

## Test data and cleanup

The smoke scenarios only authenticate, switch between existing workspaces and navigate.
They do not provision accounts or workspaces and do not write business records. Close the
browser after a run; Playwright discards its temporary session. Remove the synthetic user
and workspaces only from the disposable local/staging project using its normal admin
workflow. For local Supabase, `supabase db reset` can recreate the disposable database,
but it deletes all local test data; never point that command at a remote project.

Screenshots, traces, videos and HTML reports are written under ignored `test-results/`
and `playwright-report/` directories and must not be committed.
Trace artifacts can include authenticated page and network context. Keep them local; inspect
and sanitize before sharing, and delete them after debugging. Never commit the synthetic
account password or browser authentication state.
