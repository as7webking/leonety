-- Only after a verified BEFORE snapshot (56 direct owner grants, no grant options).
-- Abort on drift; never apply to a project lacking that baseline.
do $restore$
declare
  target regclass;
begin
  if current_user <> 'postgres' then raise exception 'Expected postgres'; end if;
  foreach target in array array['public.companies'::regclass,
    'public.app_access'::regclass,
    'public.billing_subscriptions'::regclass,
    'public.expenses'::regclass,
    'public.invoices'::regclass,
    'public.invoice_items'::regclass,
    'public.invoice_payments'::regclass] loop
    execute format('lock table %s in access exclusive mode nowait', target);
    if not exists (select from pg_class where oid = target and relowner = current_user::regrole
                   and relkind = 'r' and relrowsecurity)
       or exists (
         select from (values ('anon'::name), ('authenticated'::name)) roles(client)
         where has_table_privilege(client, target, 'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
            or has_any_column_privilege(client, target, 'REFERENCES')
       ) then raise exception 'Unexpected rollback state for %', target; end if;
  end loop;
  grant truncate, references, trigger, maintain on table
    public.companies,
    public.app_access,
    public.billing_subscriptions,
    public.expenses,
    public.invoices,
    public.invoice_items,
    public.invoice_payments
  to anon, authenticated;
end
$restore$;
