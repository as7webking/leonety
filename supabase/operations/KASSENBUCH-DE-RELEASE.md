# Buchhaltung DE production release package

This package is preparation only. It does not apply SQL, change production availability, or activate a workspace.

## Current release gate

- Registry status remains `planned`; the production route and APIs remain unavailable.
- The nonproduction override is deliberately limited to local/declared staging environments.
- The repository has no `supabase/config.toml`; its current-schema baseline file is empty. The repository alone therefore does not recreate the pre-existing `companies` / `app_access` schema needed by these migrations.
- No standard `supabase_migrations.schema_migrations` relation was found in the previously supplied production metadata. Object presence is not migration-history evidence.
- Previously reported SQL Editor errors for `20261207150000.sql` and `20261207160000.sql` mean the guarded migrations must not be blindly rerun. They do not prove that every object in either migration is correct or fully deployed.
- The tracked chain is not currently proven replayable from an empty database: `20261128110000.sql` declares `cash_book_assert_access(uuid,boolean)` as `boolean` and uses it in the register/entry RLS `USING` policies; `20261202120000.sql` requires that same helper to be `void` and to serialize writes with `FOR SHARE`. The read-helper migration `20261201135000.sql` creates `cash_book_can_read_v1`, but does not replace the two earlier register/entry policy expressions. Do not edit or replay those deployed files until deployment state and the intended policy contract are resolved.

## Migration order

Apply only after each file has been compared with the preflight metadata and an approved deployment plan. Stop at the first discrepancy or guard exception. This is the Kassenbuch/addon subset, in timestamp order; it is not a substitute for the existing core schema baseline.

1. `supabase/migrations/20261126190000.sql` — workspace activation persistence; requires existing `public.companies`.
2. `supabase/migrations/20261128110000.sql` — register and append-only ledger foundation; requires `companies` and activation persistence.
3. `supabase/migrations/20261128120000.sql` — guarded register/post/correction RPCs.
4. `supabase/migrations/20261201120000.sql` — register metadata and balance RPCs.
5. `supabase/migrations/20261201130000.sql` — posting/date guards and period-close support.
6. `supabase/migrations/20261201135000.sql` — reproducible read-only owner helper `cash_book_can_read_v1`.
7. `supabase/migrations/20261201140000.sql` — reconciliations, adjustments and immutable period closures.
8. `supabase/migrations/20261201150000.sql` — private receipt bucket, receipt metadata and authorized receipt RPC.
9. `supabase/migrations/20261202120000.sql` — share-lock serialization of writes against deactivation; its existing helper return-type precondition is a confirmed chain blocker described above.
10. `supabase/migrations/20261203100000.sql` — account-scoped activation limit RPC; depends on billing access/subscription schema and activation audit infrastructure.
11. `supabase/migrations/20261205120000.sql` — explicit downgrade operational selections and related billing/activation serialization.
12. `supabase/migrations/20261207120000.sql` — atomic same-workspace register transfers.
13. `supabase/migrations/20261207150000.sql` — receipt history/multiple-attachment extension; prior guarded-object error requires schema comparison before any retry.
14. `supabase/migrations/20261207160000.sql` — immutable EUR denomination snapshots; prior `denomination_snapshot already exists` error requires full function/trigger/constraint comparison before any retry.
15. `supabase/migrations/20261208100000.sql` — workspace-specific addon settings.

The entitlement migrations are required for the currently implemented addon activation quota and downgrade restriction behavior. None of these files should be replayed as a bulk SQL Editor paste against an unknown partially deployed schema.

## Read-only SQL

Run the complete query in [kassenbuch-production-preflight.sql](./kassenbuch-production-preflight.sql) in the Supabase SQL Editor. Select **No limit** before running, then export the complete result as CSV. It reports columns/types, constraints/indexes, RLS state and expressions, effective grants, function definitions/security/execute privileges, triggers, receipt bucket metadata and migration-history table presence. It does not return business records or secrets.

After a separately approved deployment, run [kassenbuch-post-deployment-verification.sql](./kassenbuch-post-deployment-verification.sql), export all rows, and review every `MISSING`, `*_MISSING`, `*_MISMATCH`, `*_GRANTED`, `DISABLED`, `SHARE_LOCK_MISSING` result. `PRESENT_INSPECT_EXPRESSION` is not a pass by itself: compare its `USING`/`WITH CHECK` output with the reviewed migration. These queries verify metadata only, not runtime authorization.

If the history relation is absent, do not create a replacement history table and do not infer applied migrations from existing objects. A SQL Editor execution does not register a repository migration. Keep a reviewed external deployment log; reconcile CLI migration history only after an administrator has established the project's actual migration tracking mechanism and approved that history write.

## Local / isolated acceptance

The current checkout cannot run the local database acceptance yet: Docker is unavailable, `supabase/config.toml` is absent, and the ignored `.env.local` points to a remote Supabase host. Do not use that env file for mutations. The existing E2E runner refuses remote Supabase in local mode, and its README explicitly states that Kassenbuch posting/activation acceptance is not covered.

Only after the migration-chain blocker above is corrected/reconciled and a disposable core-schema baseline is available, install/start Docker Desktop and initialize the local Supabase CLI project (the `init` command creates a new tracked config file):

```sh
brew install --cask docker
open -a Docker
supabase init
supabase start
supabase db reset
```

`supabase db reset` is destructive to that local project's data and must never target a remote project. Do not run these commands against a linked or production project. Then set local-only environment values in the shell (do not copy `.env.local`):

```sh
export LEONETY_DEPLOYMENT_ENV=local
export LEONETY_KASSENBUCH_DE_NONPRODUCTION=true
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
export NEXT_PUBLIC_SUPABASE_ANON_KEY='<anon key printed by local supabase status>'
export SUPABASE_SERVICE_ROLE_KEY='<service_role key printed by local supabase status>'
export E2E_TARGET=local
export E2E_BASE_URL=http://127.0.0.1:3177
export E2E_SUPABASE_URL=http://127.0.0.1:54321
export E2E_SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY"
export E2E_SUPABASE_SERVICE_ROLE_KEY="$SUPABASE_SERVICE_ROLE_KEY"
export E2E_TEST_EMAIL='<synthetic local account email>'
export E2E_TEST_PASSWORD='<synthetic local account password>'
export E2E_ALLOW_MUTATIONS=YES
npm run test:e2e
```

The full Kassenbuch scenario must use a synthetic authorized owner and a second workspace; verify activate, register, explicit opening balance, income/expense, balance after reload, correction, report, deactivate/reactivate and workspace isolation. Add database-level checks for concurrent post/deactivation and entitlement limits. Do not report those scenarios as passed until actually run against that isolated database.

## Production procedure and recovery

1. Take/confirm a recoverable Supabase backup or point-in-time recovery window with the database administrator.
2. Run the preflight SQL and compare the full output with each migration. The known receipt and denomination collisions, absent history, and boolean/void mismatch are stop conditions, not instructions to drop objects or bypass guards.
3. Have the database administrator prepare a reviewed reconciliation/correction for the exact observed schema. Do not edit already-deployed migration files or invent migration history to make the chain look clean.
4. Obtain explicit production database deployment approval. Apply only the reviewed, individually ordered SQL migration files through the agreed Supabase workflow, one migration at a time; stop on any error and rerun read-only inspection before doing anything else.
5. Run post-deployment metadata verification, then isolated production-equivalent runtime authorization checks with synthetic identities in staging: owner activation/deactivation, another-workspace denial, persisted posting/reload, write-versus-deactivation serialization, disabled-write rejection and authorized historical reads.
6. Keep registry status `planned` until metadata and runtime checks are verified and the product owner explicitly approves release.

There is no safe automatic down-migration for immutable financial history. On error, stop writes, preserve the current data, rerun read-only metadata inspection, and use the administrator's tested backup/PITR recovery or a reviewed forward-fix. Do not drop tables, delete ledger/receipt rows, or replay a guarded migration merely to clear an error.

After all release gates are met, the availability change is in `src/lib/addons/registry.ts` (`status: 'planned'` to `'available'`). Existing API authorization, persisted activation and dynamic sidebar use the registry/runtime gate; the addon must remain disabled by default. No Landing/public addon page change is part of this release.
