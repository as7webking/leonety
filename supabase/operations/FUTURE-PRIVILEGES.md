# 33314: future public tables, PostgreSQL 17+

Operator proposal only. No automatic migration. Do not replay core hardening.
Scope: new public tables created as postgres, including table-like objects
such as views. Existing tables, sequences, functions, global defaults,
service_role, and objects created by supabase_admin are outside this change.

## Before

1. Confirm project and deployment role. Run future-privileges-verification.sql
   as postgres and save BEFORE. Expect 24 rows for two creators. Global rows
   include built-in defaults when no explicit ACL exists; public rows are
   additive. r = relations, f = functions. Stop if the application creator
   is not postgres or the version is below 170000.
2. Require direct, creator-issued, non-grantable TRUNCATE, REFERENCES,
   TRIGGER and MAINTAIN for both anon and authenticated in postgres/public/r.
   Stop for any additional global, inherited or PUBLIC source of these rights,
   client schema CREATE, missing grant, grant option or unexpected baseline.
   A schema-specific revoke cannot cancel a global grant. Check external
   schema tools do not require these rights as client roles.
3. Require explicit approval and exclusive migration window. No concurrent
   object creation or grant changes. Use one SQL Editor session as postgres.

## Approved change only

```sql
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from anon, authenticated restrict;
```

Run future-privileges-verification.sql again immediately. Compare by creator,
scope, kind and client: only the two postgres/public/r client rows should
lose the four named grants each. Verify unchanged DML and all other rows
(including service_role, global, functions and supabase_admin). Stop rollout
on differences. Test the first new relation's effective privileges with
has_table_privilege for each role and right and has_any_column_privilege
for REFERENCES before deployment. Review subsequent explicit grants too.

## Rollback

Only with the exact BEFORE above, verified expected AFTER and no intervening
changes, under the same freeze and approval, run as postgres:

```sql
alter default privileges for role postgres in schema public
  grant truncate, references, trigger, maintain on tables to anon, authenticated;
```

Re-run the same query; require equality with BEFORE. Defaults are not
retroactive: inventory objects created in the interval and review individually.
Never grant ALL to compensate. For drift stop and reconcile with the DBA.

## Migration convention

- Use postgres for application DDL. Keep managed creators separate. Do not
  assume membership in supabase_admin or change its ACLs. If another creator
  is unavoidable, review its global and scoped defaults separately and
  explicitly revoke these four client rights on each new table in the same
  transaction before exposure. Never assume postgres settings cover it.
- Enable RLS and define owner/workspace policies before exposing a new table.
  Grant only reviewed DML. Existing onboarding, invoice, expense and payment
  paths use reads/writes or authorized RPCs, not maintenance or schema DDL.
  Preserving DML defaults does not authorize exposing a new table.
- Review EXECUTE independently: inspect PUBLIC plus direct and inherited
  grants. For each new function revoke unneeded client and PUBLIC execution
  by exact signature in its creation transaction. Grant only intended callers.
  Prefer INVOKER; check base privileges and RLS. For DEFINER pin search_path,
  qualify objects and validate caller and workspace. Do not change global
  function defaults or existing trigger/RPC permissions as part of this step.

References: [PostgreSQL defaults](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html),
[Supabase roles](https://supabase.com/docs/guides/database/postgres/roles).
