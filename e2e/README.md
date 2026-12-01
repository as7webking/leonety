# Browser E2E

Playwright tests cover the existing login flow, dashboard, responsive navigation,
workspace switching, core business routes, visible finance date filters, and an explicitly
opt-in local finance workflow. Each test uses a fresh browser context; no storage state,
password or authentication token is written to the repository.

## Local isolated setup

1. Use a disposable local Supabase project (`supabase start`). Do not reuse `.env.local`
   credentials as E2E credentials. The Playwright web server overrides the app's Supabase
   URL/key with the explicit `E2E_*` values and blanks the service-role key.
2. Create one synthetic test account and at least two synthetic workspaces in that local
   project. Do not use a real customer account. The tests do not require pre-seeded
   financial rows.
3. Set the required environment variables in the shell that will run Playwright. The
   finance workflow that creates synthetic rows is gated by `E2E_ALLOW_MUTATIONS=YES` and
   runs only in local mode:

   ```sh
   export E2E_TARGET=local
   export E2E_BASE_URL=http://127.0.0.1:3177
   export E2E_SUPABASE_URL=http://127.0.0.1:54321
   export E2E_SUPABASE_ANON_KEY='the local anon key'
   export E2E_SUPABASE_SERVICE_ROLE_KEY='the local service_role key (only for private receipt upload tests)'
   export E2E_TEST_EMAIL='synthetic-e2e@example.invalid'
   export E2E_TEST_PASSWORD='a unique local-only password'
   export E2E_ALLOW_MUTATIONS=YES
   ```

4. Install browser binaries once, then run:

   ```sh
   npm run test:e2e:install
   npm run test:e2e
   ```

The runner starts Next.js on the configured loopback origin and refuses to reuse an
already-running server. It refuses remote Supabase URLs in local mode.
The service-role key is optional and is passed only to the local Next.js server when
`E2E_TARGET=local`; it is never exposed to browser code. Use only the key printed for
the disposable local Supabase project, never a staging or production key. Without it,
private Kassenbuch receipt upload tests cannot exercise the server-side Storage path.

## Isolated staging

Staging is opt-in and must use a dedicated non-production deployment and Supabase project
with only synthetic accounts. Set `E2E_TARGET=staging`, `E2E_ALLOW_STAGING=YES`,
`E2E_CONFIRM_ISOLATED_TARGET=YES`, and set `E2E_BASE_URL` / `E2E_SUPABASE_URL` to the
same origins as `E2E_STAGING_BASE_URL` / `E2E_STAGING_SUPABASE_URL`. Both staging origins
must use HTTPS. Verify the deployed staging app itself points to that isolated Supabase
project before running; the browser runner cannot inspect deployment secrets. Production
hosts are rejected. The data-mutation workflow is deliberately local-only and remains
skipped for staging; staging runs navigation and read-only route checks only.

## Test data and cleanup

Read-only scenarios authenticate, switch between existing workspaces and navigate. The
opt-in local finance workflow creates one income and one expense, exercises edit, date
filtering, selection, print/export and the derived Transactions view, then deletes the
synthetic finance rows through the application UI in `finally` cleanup. Saved Views live
only in the disposable browser context. Because process termination can interrupt cleanup,
use a disposable local Supabase project and run `supabase db reset` after the test if residue
is suspected. That command deletes all local test data; never point it at a remote project.
No invoice issuance, contract finalization, Kassenbuch posting or other irreversible
document operation is performed by this initial suite.

Invoice/contract immutability and Kassenbuch posting need dedicated isolated fixtures and
database-level scenarios; they are not claimed as browser-verified by this initial suite.

Screenshots, traces, videos and HTML reports are written under ignored `test-results/`
and `playwright-report/` directories and must not be committed.
Trace artifacts can include authenticated page and network context. Keep them local; inspect
and sanitize before sharing, and delete them after debugging. Never commit the synthetic
account password or browser authentication state.
