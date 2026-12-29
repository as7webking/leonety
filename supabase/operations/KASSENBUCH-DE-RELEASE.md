# Buchhaltung DE production release package

This package is preparation only. It does not apply SQL, change production availability, or activate a workspace.

## Current release gate

- Registry status remains `planned`; the production route and APIs remain unavailable.
- The nonproduction override is deliberately limited to local/declared staging environments.
- The repository has no `supabase/config.toml`. The December public schema snapshot is nonempty but is neither live deployment evidence nor a complete Supabase backup. Do not import it into production.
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

16. `supabase/migrations/20261224120000.sql` — linked invoice cash payments; check invoice_payments composite identity, method, amount, paid_at, currency and entry references first.
17. `supabase/migrations/20261224150000.sql` — related invoice provenance and revision guards. Review against later invoice protections separately; not a standalone addon prerequisite or permission to replace existing invoice triggers.
18. `supabase/migrations/20261225130000.sql` — server audit timestamps including zz_stamp_cash_posting. Also touches core finance; require separate compatibility review.
19. `supabase/migrations/20261228130000.sql` — workspace_addon_events, activation event trigger and security-invoker workspace_addon_lifecycle view. Never synthesize old activation dates.
20. `supabase/migrations/20261229120000.sql` — standalone reversal RPC. Requires the payment link table, transfers, existing ledger guards, access and nonnegative checks. Apply only if this exact signature is absent, dependencies match and SQL is approved. A different existing definition is drift, not a reason to replay.

The entitlement migrations are required for the currently implemented addon activation quota and downgrade restriction behavior. None of these files should be replayed as a bulk SQL Editor paste against an unknown partially deployed schema.

## Read-only SQL

For the initial review run only [kassenbuch-production-preflight.sql](./kassenbuch-production-preflight.sql) in the intended production project's SQL Editor. Select **No limit**, run the entire single statement, then export Results as CSV without filters. Check the CSV data row count (excluding its header) against export_rows. Keep the original file, project alias, UTC execution time and app revision. Review identifiers for any nonstandard personal labels before sharing. No customer rows, object paths, function bodies, arbitrary settings or migration statements are requested.

Match section + object_name (including each overload) against this same query on a reviewed reference schema and the repository definitions. Compare postgres_version and schema qualification before interpreting fingerprints. SHA-256 covers deparsed definitions, not semantic equivalence: if a fingerprint differs, request a targeted private review of the affected object, not a raw dump. Check structured column/type/nullability, key order and targets, default fingerprints, index readiness, trigger event/mode, invoker view, RLS commands/roles/predicates, owner/security/search path and effective privileges. Treat missing rows, custom search paths and unexpected grants as review items. The history list is limited to relevant versions; null means unavailable, [] means none visible. Neither proves a migration was skipped.

Report core dependencies separately: finalized document/item guards (20261120120000), electronic fields (20261214120000), incoming documents and expense links (20261215120000), issued artifacts (20261215130000). The incoming-e-invoices bucket is private, 15 MiB PDF/XML; issued-invoice-artifacts is private, 5 MiB XML. These are not general prerequisites for cash posting. Do not prescribe corrections before comparing the actual export.

After a separately approved deployment, run [kassenbuch-post-deployment-verification.sql](./kassenbuch-post-deployment-verification.sql), export all rows, and review every `MISSING`, `*_MISSING`, `*_MISMATCH`, `*_GRANTED`, `DISABLED`, `SHARE_LOCK_MISSING` result. `PRESENT_INSPECT_EXPRESSION` is not a pass by itself: compare its `USING`/`WITH CHECK` output with the reviewed migration. These queries verify metadata only, not runtime authorization.

If the history relation is absent, do not create a replacement history table and do not infer applied migrations from existing objects. A SQL Editor execution does not register a repository migration. Keep a reviewed external deployment log; reconcile CLI migration history only after an administrator has established the project's actual migration tracking mechanism and approved that history write.

## Decision record for 1.0.0

BLOCKED until a current production inventory and check report are reviewed. Use the consolidated preflight for initial evidence. Reserve the detailed post-deployment checks for private operator review after approved changes. Compare every overload, owner, SECURITY DEFINER/search_path and body, not just function names. Check the activation, entitlement and selection RPCs are service-only; never grant authenticated users the internal assert_access helper to fix a check. Compare the owner-only SELECT expressions, restrictive Storage policy (both USING and WITH CHECK), effective table and column privileges, trigger targets/modes, validated PK/FK/unique/check constraints and valid indexes. In particular check idempotency, reversal uniqueness, same-workspace links, closed-period guards and the event view definition. Review every extra object or grant. A missing migration history is not proof of missing objects.

Reference isolated inventory (not a production assertion): 14 RLS tables (10 cash book, 4 addon), 28 anon/authenticated direct-write checks with no writes, 17 policies requiring expression review, 15 enabled triggers, 21 named function checks, invoker view, private cash-book-receipts (10 MiB, PDF/JPEG/PNG/WebP). More overloads require manual review. Preflight includes additional core, billing and Storage dependencies. Compare invoices and invoice_payments protection separately. Never let a successful count substitute for definition review.

## Local / isolated acceptance

Use the dedicated local stack on 127.0.0.1:55321 and the synthetic fixtures in e2e/README.md. Never use production credentials. The lifecycle SQL rolls back; the cash-release browser test retains synthetic postings. Run sequentially, with A activated and B never activated.

```sh
docker exec -i supabase_db_leonety-e2e-local psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/addon-lifecycle.sql
npm run test:e2e:local -- --project=chromium-desktop e2e/addon-catalog.spec.ts e2e/addon-details.spec.ts
LEONETY_DEPLOYMENT_ENV=local LEONETY_KASSENBUCH_DE_NONPRODUCTION=true E2E_ALLOW_MUTATIONS=YES npm run test:e2e:local -- --project=chromium-desktop e2e/cash-release.spec.ts e2e/finance-workflows.spec.ts
```

Record 500 + 250 - 45 = 705 EUR, then 750 after reversal and reload. Verify original rows, duplicate/concurrent requests, transfers, reconciliation, daily and monthly locks, private receipt downloads, A4 and CSV, retained settings, owner versus outsider and downgrade selection. Repeat operational UI on mobile and WebKit before broad rollout; desktop-only specs do not establish this.

## Production procedure and recovery

1. Take/confirm a recoverable Supabase backup or point-in-time recovery window with the database administrator.
2. Run the preflight SQL and compare the full output with each migration. The known receipt and denomination collisions, absent history, and boolean/void mismatch are stop conditions, not instructions to drop objects or bypass guards.
3. Have the database administrator prepare a reviewed reconciliation/correction for the exact observed schema. Do not edit already-deployed migration files or invent migration history to make the chain look clean.
4. Obtain explicit production database deployment approval. Apply only the reviewed, individually ordered SQL migration files through the agreed Supabase workflow, one migration at a time; stop on any error and rerun read-only inspection before doing anything else.
5. Run post-deployment metadata verification, then isolated production-equivalent runtime authorization checks with synthetic identities in staging: owner activation/deactivation, another-workspace denial, persisted posting/reload, write-versus-deactivation serialization, disabled-write rejection and authorized historical reads.
6. Keep registry status `planned` until metadata and runtime checks are verified and the product owner explicitly approves release.

There is no safe automatic down-migration for immutable financial history. On error, stop writes, preserve the current data, rerun read-only metadata inspection, and use the administrator's tested backup/PITR recovery or a reviewed forward-fix. Do not drop tables, delete ledger/receipt rows, or replay a guarded migration merely to clear an error.

Before rollout, privately inventory existing enabled workspaces and check capacity implications: changing availability can restore operations for previously enabled workspaces. Do not activate others or rewrite selections. Preserve kassenbuch-de, /app/addons/kassenbuch-de, /kassenbuch and /docs/kassenbuch-de. Keep the nonproduction override off. Test the candidate against staging first. Production smoke requires separate approval and synthetic accounts only; no write probes as part of metadata review.

Monitor activation conflicts and unexpected denials, RPC errors, duplicate postings, receipt failures, ledger/report differences and missing lifecycle events without logging financial payloads. Stop on unauthorized access, balance drift or duplicate writes. Revert to the planned build, verify route/API denial and retain all tables, ACLs, receipts, timestamps and events. The app gate alone does not revoke direct database RPC access or stop older clients. For a database incident have the DBA contain affected writes under change control, preserving read/export access where safe. Reconcile any restore in isolation before cutover, including newer ledger entries and Storage. Do not use blanket deactivation or destructive rollback.

After all release gates are met, the availability change is in `src/lib/addons/registry.ts` (`status: 'planned'` to `'available'`). Existing API authorization, persisted activation and dynamic sidebar use the registry/runtime gate; the addon must remain disabled by default. No Landing/public addon page change is part of this release.
