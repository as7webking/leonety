# Buchhaltung DE Local/Stage Runbook

## Current Runtime State

- Registry ID: `kassenbuch-de`; canonical route: `/kassenbuch`.
- The registry remains `planned` and default-disabled. The non-production runtime copy may expose it only after an explicit availability opt-in.
- Local availability requires all of: `NODE_ENV=development`, `LEONETY_DEPLOYMENT_ENV=local`, `LEONETY_KASSENBUCH_DE_NONPRODUCTION=true`, and `NEXT_PUBLIC_SUPABASE_URL` using HTTP loopback (`localhost`, `127.0.0.1`, or `::1`). A remote database URL is rejected in local mode.
- Vercel Preview availability requires `NODE_ENV=production`, `VERCEL_ENV=preview`, `LEONETY_DEPLOYMENT_ENV=staging`, the explicit addon flag, and `NEXT_PUBLIC_SUPABASE_URL` with the same HTTPS origin as `LEONETY_STAGING_SUPABASE_URL`. Verify the Supabase project ref is the dedicated staging project before enabling this flag.
- `VERCEL_ENV=production` always disables this non-production path. No workspace is auto-activated.

## Verified Repository Dependencies

1. `supabase/migrations/20261126190000.sql` creates/reconciles workspace addon activation persistence. It requires the existing `public.companies` core table and its owner model.
2. `supabase/migrations/20261128110000.sql` creates the Kassenbuch register/entry ledger, append-only protections, RLS and read policies. It requires `companies`, `workspace_addon_activations`, and `pgcrypto`/`gen_random_uuid()` support. It fails closed if conflicting cash-book objects already exist.
3. `supabase/migrations/20261128120000.sql` installs the guarded register/post/correction RPCs and grants. Apply only after 20261128110000 and review any existing schema/functions first.
4. `supabase/migrations/20261201120000.sql` adds register descriptions, owner-checked create/update/summary RPCs, currency-change protection after the first ledger entry, and an authoritative trigger requiring the confirmed opening entry to be first. It is `PREPARED`, expects the prior cash-book schema, and has not been applied locally or in production.
5. `supabase/migrations/20261201130000.sql` adds a separate receipt number, a monotonic per-register closed-through date, authoritative opening/closed-period date guards, and v2 posting/correction RPCs. It is `PREPARED`; it must follow the four migrations above and be tested only in an isolated database.
6. `supabase/migrations/20261201140000.sql` adds immutable cash-count, explicitly linked adjustment, and daily/monthly closing history, exact reconciliation snapshots, and serialized owner-authorized RPCs. It is `PREPARED`; apply only after the five prerequisites above in an isolated database. It revokes authenticated execution of the legacy close-through RPC so all new period closes create immutable history. The new API keeps count/adjustment/close controls unavailable until all three history tables are present.
7. `supabase/migrations/20261201150000.sql` adds a private 10 MiB receipt bucket, workspace-scoped immutable attachment metadata, and the guarded attachment RPC. A bucket-scoped restrictive Storage policy denies direct anon/authenticated access; uploads and short-lived signed previews/downloads go through authorized server routes. This migration is `PREPARED` and must follow all six prerequisites above. Review its additive Storage policy before any production deployment; it has not been applied here.

These are not a complete fresh-project migration chain. `20260919205522.sql` explicitly assumes the pre-2026 core tables already exist (`companies`, `clients`, `invoices`, `invoice_payments`, `incomes`, `expenses`, `time_entries`, `app_access`, among others). The repository has no `supabase/config.toml`; `supabase/baselines/CURRENT_SCHEMA_BASELINE.sql` is empty; `migration.sql` is a context-only schema dump, not a safe bootstrap. Do not run `supabase db reset` on a fresh database and assume it will seed the required core schema.

## Local Setup

Current machine inspection: Supabase CLI is installed; Docker CLI/daemon is unavailable. The commands below are setup steps, not operations performed by this task.

On macOS, install and start Docker Desktop, then verify it is ready:

```sh
brew install --cask docker
open -a Docker
docker info
```

Initialize local Supabase configuration once (review the generated `supabase/config.toml`; do not overwrite existing files):

```sh
supabase init
supabase start
```

**Stop before `supabase db reset` until a reviewed local-only bootstrap for Leonety's pre-2026 core schema exists.** The current repository migrations depend on that schema and the existing schema dump is explicitly not executable. No production dump or data should be copied into a local project.

Once the isolated project has the approved core bootstrap and all timestamped migrations reset cleanly, the expected reset command is:

```sh
supabase db reset
```

Then create a synthetic account through local Supabase Auth/Studio, use the app signup flow, and create two synthetic workspaces through the application. Do not use a production account or production Supabase URL.

## App Environment and Startup

Set these variables in an ignored local `.env.local`; never put values in Git:

- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_SUPABASE_URL` (must be the local loopback URL, normally `http://127.0.0.1:54321`)
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (local project's anon/publishable key)
- `LEONETY_DEPLOYMENT_ENV=local`
- `LEONETY_KASSENBUCH_DE_NONPRODUCTION=true` (opt-in only after the local schema reset succeeds)

`SUPABASE_SERVICE_ROLE_KEY` is required server-side only for receipt object upload, cleanup after failed metadata persistence, and short-lived signed receipt links. Never expose it with a `NEXT_PUBLIC_` prefix or commit its value. Every request first authenticates and authorizes the workspace through the user's session; there is no test auth bypass.

Start the app:

```sh
npm run dev
```

Open `http://localhost:3000/login`. Sign in with the synthetic owner, choose one of that owner's workspaces, open Addons & Extensions, and explicitly activate Buchhaltung DE. The activation is persisted per workspace. The Kassenbuch link should appear in the addon sidebar group; open `/kassenbuch`, create a named register with its currency and optional description, then explicitly record the actual opening date and amount with confirmation before posting cash movements. Balances are calculated independently per register and currency. Reload and verify persisted entries. Switch to the second workspace and verify its activation and ledger remain independent. Archive a register; its history remains readable/printable while posting is rejected. Reactivate to restore it.

## API/Route Authorization Checks

With no session, addon activation and Kassenbuch APIs must reject requests. With an authenticated user, another owner's workspace must be rejected. With availability off, `/kassenbuch` returns not-found and Kassenbuch APIs return unavailable. With availability on but no activation row (or `enabled=false`), Kassenbuch APIs return not-installed/disabled and cannot post. Only after owner activation should register and entry operations persist. Verify reload and workspace switching rather than relying only on the sidebar.

The API source checks and domain tests exist, but real database persistence, RLS behavior, browser route behavior, and activation/deactivation have **not** been runtime-verified in an isolated database in this environment.

## E2E Commands

After the disposable local database is bootstrapped and synthetic test account/two workspaces are created, use the existing protected E2E runner (see `e2e/README.md`):

```sh
export E2E_TARGET=local
export E2E_BASE_URL=http://127.0.0.1:3177
export E2E_SUPABASE_URL=http://127.0.0.1:54321
export E2E_SUPABASE_ANON_KEY='<local anon key>'
export E2E_TEST_EMAIL='<synthetic test email>'
export E2E_TEST_PASSWORD='<local-only password>'
npm run test:e2e
```

The current E2E suite verifies route/navigation and addon-unavailable behavior. It does not yet include a Kassenbuch persistence/activation Playwright flow. Keep mutation opt-in local-only, use a disposable database, and run `supabase db reset` after tests if synthetic residue is suspected.

## Staging Option

For a dedicated Vercel Preview deployment only, set `LEONETY_DEPLOYMENT_ENV=staging`, `LEONETY_KASSENBUCH_DE_NONPRODUCTION=true`, and `LEONETY_STAGING_SUPABASE_URL` to the dedicated staging Supabase origin. Ensure the public Supabase URL matches it exactly. Confirm the staging project reference and synthetic account/workspace fixtures in the provider console before enabling. Never set these values on Production. Activation remains a per-owner workspace action.

## Current Blockers

- No Docker command/daemon is available in the inspected environment.
- No Supabase CLI config exists yet.
- No runnable pre-2026 core schema bootstrap exists in the repository; the tracked baseline is empty and the legacy dump is non-executable context.
- Therefore the seven Kassenbuch/addon migrations have not been applied locally, real persistence or private Storage behavior has not been tested, and E2E could not be run. Production DBs were not contacted or changed.
