# Electronic invoice deployment

Snippet 77 confirms the two bucket configurations only, not table absence or
policy safety. Snippet 76 reported the tables missing at that time. Neither
establishes migration history. Do not replay Kassenbuch migrations.

1. DBA: confirm backup/PITR, review storage.objects policies and run
   einvoice-deployment-verification.sql and einvoice-release-targeted-preflight.sql
   in the intended project. Export all results. Check that the two target
   tables are still absent and both buckets match snippet 77. Check the unique
   valid invoices_company_id_id_unique index on (company_id, id).
2. Compare 20261214120000.sql with current columns AND constraints. If already
   equivalent, do not replay solely because columns exist. If incomplete,
   review its guards and dependencies in an isolated copy before approval.
3. After separate approval, run the reviewed contents of
   supabase/migrations/20261215120000.sql in SQL Editor, then
   supabase/migrations/20261215130000.sql. Each is transactional. Stop on any
   error. Never drop existing objects to bypass a guard. These files tolerate
   matching pre-existing buckets, not pre-existing tables.
4. Rerun einvoice-deployment-verification.sql with all rows exported. Expect
   both tables present, RLS enabled, owner-only SELECT policies, authenticated
   SELECT but no INSERT/UPDATE/DELETE, anon no access, an enabled immutable
   update/delete trigger on issued artifacts, workspace composite FK and
   unique invoice/format constraint. Both buckets private with matching limits
   and MIME types. Review any storage policy granting direct object access.
5. Test synthetic owners in isolated staging: authorized upload/download,
   cross-workspace denial, duplicate detection, immutable artifact rejection,
   checksum and explicit expense review. No automatic financial posting.
   Record migration execution separately; do not fabricate migration history.

Recovery: stop affected writes; preserve storage and database records. Inspect
metadata and transaction errors, then review a forward fix with the DBA.
Restore backup/PITR to an isolated project first if data is damaged. Do not
delete issued artifacts or buckets as an automatic rollback.

Scope: issued storage currently supports XRechnung UBL XML only. Incoming
review prefills an expense form; it does not persist a formal expense-to-source
foreign key. PDF/A-3 generation and durable expense linkage require separately
reviewed implementation. Metadata checks do not prove runtime authorization.
