-- PG17+. Run before and after as the actual migration login. No application data.
with creators as (
  select oid, rolname from pg_roles where rolname in ('postgres','supabase_admin',current_user)
), defaults as (
  select r.rolname, k.kind, s.scope, d.oid is not null as explicit_acl,
    case when s.ns = 0 then coalesce(d.defaclacl, acldefault(k.kind,r.oid))
         else coalesce(d.defaclacl, '{}'::aclitem[]) end as acl
  from creators r
  cross join (values ('r'::"char"), ('f'::"char")) k(kind)
  cross join (values (0::oid,'global'), ('public'::regnamespace::oid,'public')) s(ns,scope)
  left join pg_default_acl d on d.defaclrole=r.oid and d.defaclobjtype=k.kind
    and d.defaclnamespace=s.ns
)
select current_user as operator, current_setting('server_version_num') as version,
  d.rolname as creator, d.scope, d.kind, d.explicit_acl, c.client,
  has_schema_privilege(c.client,'public','CREATE') as client_can_create,
  coalesce(jsonb_agg(jsonb_build_object(
    'source', case when a.grantee=0 then 'PUBLIC' when a.grantee=c.client::regrole
                   then 'direct' else 'inherited' end,
    'creator_grant', a.grantor=d.rolname::regrole,
    'privilege', a.privilege_type, 'grantable', a.is_grantable
  ) order by a.grantee,a.privilege_type) filter (where a.grantee is not null),'[]') as grants
from defaults d cross join (values ('anon'::name),('authenticated'::name),('service_role'::name)) c(client)
left join lateral aclexplode(d.acl) a on
  case when a.grantee=0 then true else pg_has_role(c.client,a.grantee,'USAGE') end
group by d.rolname,d.scope,d.kind,d.explicit_acl,c.client
order by creator,scope,kind,client;
