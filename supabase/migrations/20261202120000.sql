-- Serialize Kassenbuch writes against concurrent workspace addon deactivation.
-- Apply only after reviewing the deployed cash_book_assert_access definition.

do $preflight$
declare
  access_function regprocedure := to_regprocedure('public.cash_book_assert_access(uuid,boolean)');
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.workspace_addon_activations') is null
    or access_function is null then
    raise exception 'Kassenbuch access prerequisites are missing; inspect schema before applying this migration';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc p
    where p.oid = access_function
      and p.prosecdef
      and p.prorettype = 'void'::regtype
      and p.prosrc ilike '%owner_id = auth.uid()%'
      and p.prosrc ilike '%workspace_addon_activations%'
      and p.prosrc ilike '%p_require_enabled and not exists%'
  ) then
    raise exception 'cash_book_assert_access differs from the verified void-returning implementation; inspect schema drift before replacing it';
  end if;
end;
$preflight$;

create or replace function public.cash_book_assert_access(p_company_id uuid, p_require_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  addon_enabled boolean;
begin
  if p_require_enabled is null then
    raise exception 'Addon access mode is required' using errcode = '22023';
  end if;
  if auth.uid() is null or not exists (
    select 1 from public.companies c
    where c.id = p_company_id and c.owner_id = auth.uid()
  ) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;

  if p_require_enabled then
    select a.enabled into addon_enabled
    from public.workspace_addon_activations a
    where a.company_id = p_company_id and a.addon_id = 'kassenbuch-de'
    for share;
  else
    select a.enabled into addon_enabled
    from public.workspace_addon_activations a
    where a.company_id = p_company_id and a.addon_id = 'kassenbuch-de';
  end if;

  if not found then
    raise exception 'Kassenbuch addon is not activated for this workspace' using errcode = '42501';
  end if;
  if p_require_enabled and not addon_enabled then
    raise exception 'Kassenbuch addon is disabled for this workspace' using errcode = '42501';
  end if;
end;
$function$;

comment on function public.cash_book_assert_access(uuid, boolean) is
  'Checks workspace ownership and addon state; write access share-locks activation until the transaction completes so deactivation is serialized with cash-book writes.';
