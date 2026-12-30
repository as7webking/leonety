-- Same read-only report before, after and after rollback. No application rows.
with targets as (
  select t, c.oid, c.relowner, c.relacl, c.relrowsecurity, c.relkind
  from unnest(array['companies','app_access','billing_subscriptions','expenses','invoices','invoice_items','invoice_payments']) t
  left join pg_class c on c.relname = t and c.relnamespace = 'public'::regnamespace
), checks as (
  select t, client, p,
    coalesce(relowner = 'postgres'::regrole and relrowsecurity and relkind = 'r',false) as valid_target,
    exists (select from aclexplode(relacl) a where a.grantee = client::regrole
      and a.grantor = relowner and not a.is_grantable and a.privilege_type = p) as direct_owner,
    has_table_privilege(client, oid, p) as effective,
    case when p = 'REFERENCES' then has_any_column_privilege(client, oid, p) end as any_column,
    exists (select from pg_attribute col cross join lateral aclexplode(col.attacl) a
      where col.attrelid = targets.oid and not col.attisdropped and a.privilege_type = p
        and case when a.grantee = 0 then true else pg_has_role(client,a.grantee,'USAGE') end) as column_acl,
    exists (select from aclexplode(relacl) a where a.privilege_type = p and
      case when a.grantee = 0 then true else a.grantee <> client::regrole and pg_has_role(client,a.grantee,'USAGE') end) as inherited
  from targets cross join unnest(array['anon','authenticated']::name[]) client
    cross join unnest(array['TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p
), report as (
  select 'admin' as section, t || ':' || client || ':' || p as item, to_jsonb(checks) as details from checks
  union all
  select 'preserve', t || ':' || client,
    jsonb_build_object('table',array(select p from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
      where has_table_privilege(client,oid,p)),
      'columns', (select jsonb_object_agg(attname,array(select p from unnest(array['SELECT','INSERT','UPDATE']) p
        where has_column_privilege(client,targets.oid,attnum,p)))
        from pg_attribute where attrelid=targets.oid and attnum>0 and not attisdropped))
  from targets cross join unnest(array['anon','authenticated','service_role']::name[]) client
  union all
  select 'defaults', d.defaclrole::text || ':' || d.defaclnamespace::text || ':' || d.defaclobjtype::text,
    jsonb_build_object('owner',case when d.defaclrole in ('postgres'::regrole,'supabase_admin'::regrole)
      then d.defaclrole::regrole::text else 'other' end,
      'scope',case when d.defaclnamespace=0 then 'global' else 'public' end,
      'grants',jsonb_agg(jsonb_build_array(case when a.grantee=0 then 'PUBLIC' else a.grantee::regrole::text end,
        a.privilege_type,a.is_grantable) order by a.grantee,a.privilege_type))
  from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
  where d.defaclnamespace in (0,'public'::regnamespace) and d.defaclobjtype in ('r','f')
    and a.grantee in (0,'anon'::regrole,'authenticated'::regrole)
  group by d.defaclrole,d.defaclnamespace,d.defaclobjtype
)
select * from report order by section,item;
