-- PG17, run as the table owner. Reject ACL drift rather than normalizing it.
do $hardening$
declare
  targets constant regclass[] := array['public.companies'::regclass,
    'public.app_access'::regclass,
    'public.billing_subscriptions'::regclass,
    'public.expenses'::regclass,
    'public.invoices'::regclass,
    'public.invoice_items'::regclass,
    'public.invoice_payments'::regclass];
  target regclass;
  client name;
  permission text;
begin
  if current_user <> 'postgres' or current_setting('server_version_num')::int < 170000 then
    raise exception 'Expected postgres owner and PostgreSQL 17+';
  end if;
  foreach target in array targets loop
    execute format('lock table %s in access exclusive mode nowait', target);
    if not exists (select from pg_class where oid = target and relowner = current_user::regrole
                   and relkind = 'r' and relrowsecurity) then
      raise exception 'Unexpected owner, table type or RLS for %', target;
    end if;
    foreach client in array array['anon','authenticated'] loop
      -- A table-level REVOKE can also remove column-level REFERENCES.
      if exists (
        select from pg_attribute col cross join lateral aclexplode(col.attacl) a
        where col.attrelid = target and not col.attisdropped
          and a.grantee = client::regrole and a.privilege_type = 'REFERENCES'
      ) then
        raise exception 'Separate column grants for % on %', client, target;
      end if;
      foreach permission in array array['TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
        if not exists (
          select from pg_class c cross join lateral aclexplode(c.relacl) a
          where c.oid = target and a.grantee = client::regrole and a.grantor = c.relowner
            and a.privilege_type = permission and not a.is_grantable
        ) then
          raise exception 'Unexpected grant for % on %: %', client, target, permission;
        end if;
      end loop;
    end loop;
  end loop;

  revoke truncate, references, trigger, maintain on table
    public.companies,
    public.app_access,
    public.billing_subscriptions,
    public.expenses,
    public.invoices,
    public.invoice_items,
    public.invoice_payments
  from anon, authenticated restrict;

  foreach target in array targets loop
    foreach client in array array['anon','authenticated'] loop
      if has_table_privilege(client, target, 'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
         or has_any_column_privilege(client, target, 'REFERENCES') then
        raise exception 'Residual administrative grant for % on %', client, target;
      end if;
    end loop;
  end loop;
end
$hardening$;
