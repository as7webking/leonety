# Browser E2E

Playwright tests cover the existing login flow, dashboard, responsive navigation,
workspace switching, core business routes, visible finance date filters, and explicitly
opt-in local workflows for finance CRUD, clients/products, invoice issuance and contract
finalization/versioning. Each test uses a fresh browser context; no storage state, password
or authentication token is written to the repository.

## Local isolated setup

The repository does not contain a complete core baseline or a Supabase config.
Do not initialize or reset the linked project in this checkout. Start Docker
Desktop, then use a **separate disposable** Supabase workdir with a reviewed
core baseline and compatible migrations. The existing migration chain has
known access-helper return-type dependencies; resolve these in the disposable
baseline before attempting replay. No production dump or customer data.

Configure that separate project's `project_id` as `leonety-e2e-<unique>` and
its API port as 55321 (use nonconflicting ports for the other services). After
the schema is ready and the local stack is running:

The dedicated workdir can be initialized with `supabase init --workdir
"$HOME/Desktop/leonety-e2e-local"` after creating that directory. Set
`project_id = "leonety-e2e-local"` and configure API 55321, database 55322,
shadow 55320, Studio 55323, mail 55324, analytics 55327 and pooler 55329.
Set the Auth site URL to `http://127.0.0.1:3177`. Keep this workdir unlinked;
do not copy environment files or `supabase/.temp` from the application.
Start, inspect and stop only this project:

```sh
export SUPABASE_TELEMETRY_DISABLED=1
export E2E_SUPABASE_WORKDIR="$HOME/Desktop/leonety-e2e-local"
supabase start --workdir "$E2E_SUPABASE_WORKDIR"
supabase migration list --local --workdir "$E2E_SUPABASE_WORKDIR"
supabase stop --workdir "$E2E_SUPABASE_WORKDIR"
```

Startup alone does not initialize the application schema. The repository's
timestamp-only SQL filenames are skipped by the Supabase CLI, and the original
chain assumes a core baseline. Do not blindly rename or replay these files
against the current production-schema snapshot. Review the baseline and
grants, then restore and validate only in a dedicated disposable database.
On the tested ARM64 host, PostgREST v16.4 failed with `exec format error`;
startup stopped the new stack. Do not remove or retag shared images used by
other projects. Use a compatible Supabase CLI/image release before retrying.
The pooler is disabled by default; its configured port is reserved only if
enabled. Check other enabled service ports before starting.

```sh
export SUPABASE_TELEMETRY_DISABLED=1
export E2E_SUPABASE_WORKDIR=/absolute/path/to/disposable-project
export E2E_CONFIRM_DISPOSABLE=YES
npm run test:e2e:setup
npm run test:e2e:install
npm run test:e2e:local
```

Run `npm run test:e2e:check` to check the disposable container's required
tables, RLS flags and private buckets without reading application records.
Setup runs this check before creating an Auth user. It requires the same
workdir and confirmation variables. It does not prove policy correctness or
runtime authorization; those require authenticated tests. The default
`monvia` stack on port 54321 is not accepted by this setup.

Setup provisions two synthetic identities, two owner workspaces and a separate
unauthorized workspace. It uses the existing manual access model for the
owner's second workspace, without disabling entitlement triggers. It seeds
synthetic clients, products, employees, draft invoices, finance and time rows.
An optional `E2E_SEED_KASSENBUCH=YES` provisions a register and explicitly
confirmed opening balance through authenticated RPCs in the isolated project;
also set `LEONETY_DEPLOYMENT_ENV=local` and
`LEONETY_KASSENBUCH_DE_NONPRODUCTION=true` when seeding. Use only after
the nonproduction addon gate and REST are working. No payment
or issued invoice is fabricated. Credentials are stored in ignored
`.env.e2e.local` with mode 0600. A failed setup may leave synthetic users;
inspect local Auth before retrying if credential persistence failed.

The local Playwright server uses an environment allowlist and prevents Next
from loading the application's `.env.local`. For enabled Kassenbuch runs set
`LEONETY_KASSENBUCH_DE_NONPRODUCTION=true` before starting the runner.

The setup writes ignored `.env.e2e.local` with local keys and a synthetic
password; do not print or share it. The two workspaces require an account
entitled to two workspaces. If the Free limit blocks creation, use the normal
approved local entitlement provisioning process; do not disable triggers.
Mutation tests remain opt-in: add `E2E_ALLOW_MUTATIONS=YES` to the ignored
environment file only after confirming the database is disposable. Setup
never resets the database. If account creation was interrupted before local
credentials were saved, inspect the disposable Auth project before retrying.

1. Use a disposable local Supabase project (`supabase start`). Do not reuse `.env.local`
   credentials as E2E credentials. The Playwright web server overrides the app's Supabase
   URL/key with the explicit `E2E_*` values and blanks the service-role key.
2. Create one synthetic test account and at least two synthetic workspaces in that local
   project. Do not use a real customer account. The tests do not require pre-seeded
   financial rows.
3. Set the required environment variables in the shell that will run Playwright. All
   browser mutations are gated by `E2E_ALLOW_MUTATIONS=YES` and run only in local mode:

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
hosts are rejected. The data-mutation workflows are deliberately local-only and remain
skipped for staging; staging runs navigation and read-only route checks only.

## Test data and cleanup

Read-only scenarios authenticate, switch between existing workspaces and navigate. The
finance workflow creates synthetic income/expense rows, exercises CRUD, date filters,
sorting, page-size selection, row selection, print/export, Saved Views and Transactions,
then deletes those finance rows in `finally`. The core-record workflow creates and archives
a synthetic client/product. The document workflow issues an invoice and finalizes a
contract, then creates a contract version; these records are intentionally immutable or
historical and cannot always be cleaned up through the UI. Run those scenarios only against
a disposable local Supabase project and execute `supabase db reset` after the run. This
deletes all local test data; never point it at a remote project. Cleanup in `finally` is
best-effort and may not run after process termination.

Browser scenarios verify the issued invoice's read-only UI and the finalized contract's
version/print workflow. They do not prove direct database mutation rejection, historical FX
provider behavior, exact Dashboard aggregate reconciliation, addon activation persistence,
or Kassenbuch posting/correction integrity. Those need dedicated isolated fixtures and
database-level scenarios; do not report them as browser-verified. Kassenbuch remains planned
and inaccessible; the browser smoke test checks that its route and write API stay closed.

Screenshots, traces, videos and HTML reports are written under ignored `test-results/`
and `playwright-report/` directories and must not be committed.
Trace artifacts can include authenticated page and network context. Keep them local; inspect
and sanitize before sharing, and delete them after debugging. Never commit the synthetic
account password or browser authentication state.
