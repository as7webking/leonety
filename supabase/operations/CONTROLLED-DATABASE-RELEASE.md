# Controlled database release

Decision: NO-GO pending isolated replay, production metadata review and approval.
No SQL has been executed by this package.

1. DBA: confirm backup/PITR and restore capability. Run
   release-database-metadata.sql manually in the intended SQL Editor.
   Export all rows (disable the editor row limit). Review function definitions
   for sensitive literals before sharing. Compare policies, effective grants,
   triggers, constraints and bucket settings to the final migration definitions.
   A missing history table or existing object is not proof of migration status.
2. Developer: establish a disposable database with a reviewed core baseline;
   CURRENT_SCHEMA_BASELINE.sql is empty. Resolve the boolean/void access-helper
   dependency and policy expressions before replay. Do not edit deployed files
   or invent history. Replay and run authenticated isolation, immutability,
   concurrency, storage and activation tests there.
3. DBA: reconcile each production object against the reviewed chain. Stop on
   existing incompatible objects, especially receipt and denomination extensions.
   Obtain separate deployment approval and a reviewed forward reconciliation
   plan before applying anything. Do not blindly run db push or guarded files.
4. Candidate files, in dependency order after core baseline (each .sql in
   supabase/migrations):
   20261120120000, 20261126180000, 20261126190000,
   20261128110000, 20261128120000, 20261201120000, 20261201130000,
   20261201135000, 20261201140000, 20261201150000, 20261202120000,
   20261203100000, 20261205120000, 20261207120000, 20261207150000,
   20261207160000, 20261208100000, 20261214120000, 20261215120000,
   20261215130000. This is a review order, not a list to replay in production.
   Check preceding core/security and billing migrations and their dependencies
   separately. Apply only individually approved missing changes; stop on error.
5. Rerun the same metadata query after deployment. Expect enabled RLS, owner
   policies, guarded immutable history and restricted write grants. The incoming
   and issued artifact buckets must be private, with 15 MiB and 5 MiB limits
   respectively and the MIME types in their migrations. Review storage policies
   and server-only upload/download authorization as well. Metadata is not a
   runtime authorization test.
6. Only with separate approval for production mutations, use dedicated synthetic
   workspaces: verify owner activation, cross-workspace denial, posting and
   correction, disabled writes, historical reads, artifact download and checksum.
   Otherwise run these in isolated staging and mark production runtime unverified.
   Keep Kassenbuch planned until explicit release approval.

Recovery: stop affected writes, preserve records and storage objects, capture
metadata and review a forward fix. For data corruption involve the DBA and
restore backup/PITR into an isolated recovery project first. Do not drop ledger
tables or overwrite issued artifacts. Production restoration requires separate
approval and a plan for writes since the recovery point.
