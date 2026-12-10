-- Reproducible workspace-scoped read helper required by the cash-book RLS policies.
-- Keep this migration before 20261201140000.sql, which first uses the helper.
-- Production deployment requires separate schema and migration-history review.

begin;

do $preflight$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.workspace_addon_activations') is null then
    raise exception 'Kassenbuch read-helper prerequisites are missing; inspect workspace and addon schema';
  end if;

  if to_regprocedure('public.cash_book_can_read_v1(uuid)') is not null
    and not exists (
      select 1
      from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_can_read_v1(uuid)')
        and p.prorettype = 'boolean'::regtype
        and p.prosecdef
        and p.provolatile = 's'
        and p.prosrc ilike '%auth.uid()%'
        and p.prosrc ilike '%public.companies%'
        and p.prosrc ilike '%owner_id = auth.uid()%'
        and p.prosrc ilike '%public.workspace_addon_activations%'
        and p.prosrc ilike '%addon_id = ''kassenbuch-de''%'
    ) then
    raise exception 'Existing cash_book_can_read_v1 differs from the verified read-only contract; inspect drift';
  end if;
end;
$preflight$;

create or replace function public.cash_book_can_read_v1(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select auth.uid() is not null
    and exists (
      select 1
      from public.companies c
      where c.id = p_company_id
        and c.owner_id = auth.uid()
    )
    and exists (
      select 1
      from public.workspace_addon_activations a
      where a.company_id = p_company_id
        and a.addon_id = 'kassenbuch-de'
    );
$function$;

revoke all on function public.cash_book_can_read_v1(uuid) from public, anon;
grant execute on function public.cash_book_can_read_v1(uuid) to authenticated;

comment on function public.cash_book_can_read_v1(uuid) is
  'Allows an authenticated workspace owner to read Kassenbuch history while an activation record exists, including after deactivation; it never grants write access.';

commit;
