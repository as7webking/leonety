# Isolated baseline recovery

The public snapshot in `supabase/baseline/production-public-schema.sql` is a
current-state snapshot, not a pre-migration baseline. Do not replay the entire
historical chain on top of it or mark migrations applied based on table presence.
Never use this procedure against a linked or production project.

## Evidence and boundaries

The first historical migration, `20260919205522.sql`, assumes
`public.companies`, `clients`, `invoices`, `invoice_items`, `invoice_payments`,
`incomes`, `expenses`, `time_entries` and `app_access` already exist.
`migration.sql` is a partial context dump, not an executable baseline.
The current public snapshot includes the addon, cash-book and e-invoice
tables. It does not include managed `auth`/ `storage` objects, bucket rows,
storage policies or triggers attached to managed tables.

The supplied snapshot contains a session `SET row_security = off`; exclude
that statement from a local restore copy. Do not disable RLS. Review function
bodies, defaults, ACLs and all top-level statements for secrets before using or
committing the export. A schema-only dump does not establish that definitions
match the intended release or that effective privileges are safe.

## Recovery procedure

1. Use a new unlinked disposable Supabase project with ID
   `leonety-e2e-local` and API port 55321. Verify the Docker container names
   and workdir first. Do not reset an existing database. Resolve any CLI image
   startup failure before proceeding; do not retag shared images.
2. Obtain a reviewed schema-only public snapshot and separate read-only
   metadata for managed storage policies, bucket configuration, auth triggers,
   extensions and effective grants. Do not export auth users, table data,
   storage objects, secrets or production migration history as a local ledger.
3. In the new disposable project only, restore the reviewed public snapshot
   against the managed Supabase schemas. Review its ACLs against the final
   migration definitions: PostgreSQL default grants can survive a dump restore.
   Apply an explicitly reviewed local ACL reconciliation, including function
   EXECUTE grants. Do not grant browser roles access to protected writes.
4. Recreate only approved bucket configuration and storage policies from the
   verified metadata. No file contents. Review managed auth triggers separately;
   never copy auth records. Recreate only triggers whose definitions are verified.
5. Compare the restored definitions, constraints, policies, grants and triggers
   to each historical migration. Treat already-present objects as evidence of
   schema state, not migration history. Apply only reviewed missing changes
   in dependency order. Do not run `db push`, `db reset` or migration repair
   against a linked project. Timestamp-only filenames are skipped by the CLI.
6. Run `npm run test:e2e:check` with the dedicated workdir and explicit
   disposable confirmation. Then provision synthetic accounts via
   `npm run test:e2e:setup`. Verify authenticated RLS and storage access with
   separate users before declaring the baseline ready.

## Local verification performed

The first migration failed on missing `public.companies` in a fresh
network-isolated Supabase PostgreSQL container. The public snapshot restored
there after excluding the row-security override. All 23 required core, addon,
cash-book and e-invoice tables were present; all 64 public tables had RLS.
The restore had 415 constraints, 245 indexes, 70 public functions and one view.
It did not provide `storage.buckets` or managed auth triggers. Replaying the
first migration over the snapshot failed on missing `storage.buckets`.
These checks do not verify authenticated access or a full Supabase startup.

## Dedicated local restore

The local project `$HOME/Desktop/leonety-e2e-local` uses ports 55321/55322.
On the tested host it started with PostgREST, Studio and other nonessential
services excluded. This is a database verification mode, not a working E2E API.
Do not treat the gateway URL as proof that PostgREST is running.

For a **new empty** unlinked project only, with the reviewed snapshot unchanged:

```sh
export SUPABASE_TELEMETRY_DISABLED=1
export E2E_SUPABASE_WORKDIR="$HOME/Desktop/leonety-e2e-local"
export E2E_CONFIRM_DISPOSABLE=YES
export E2E_RESTORE_EMPTY=YES
node scripts/restore-local-e2e-baseline.mjs
node scripts/restore-local-e2e-storage.mjs
npm run test:e2e:check
```

The restore scripts refuse nonempty targets and do not reset anything.
They restore current public definitions, not historical migration records.
Do not rerun them on the already restored database. The storage script creates
only the three private buckets and the receipt restriction specified by the
repository migrations. Other managed storage policies and auth trigger
definitions still need verified metadata. No Auth users are copied.

Before E2E, resolve the PostgREST image failure and verify the REST endpoint,
then verify effective function grants, storage policies and authenticated
workspace isolation. Obtain the actual managed Auth trigger definition and
other required bucket settings using read-only metadata, not user records.
For managed trigger metadata:

```sql
select n.nspname, c.relname, t.tgname, pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid=t.tgrelid
join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('auth','storage') and not t.tgisinternal
order by 1,2,3;
```

Do not expose function bodies or secrets in shared exports. Compare trigger
definitions and referenced functions before creating any missing trigger.
