-- Account-scoped addon activation quota with server-only, serialized writes.
-- The authenticated server resolves the plan from billing_subscriptions/app_access;
-- the database owns the account-wide count and atomic activation mutation.
-- Prepared for isolated deployment review; do not apply to production without approval.

do $preflight$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.workspace_addon_activations') is null
    or to_regprocedure('public.set_workspace_addon_activation_audit()') is null then
    raise exception 'Addon activation prerequisites are missing; inspect the schema before applying this migration';
  end if;

  if to_regprocedure('public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])') is not null then
    raise exception 'Addon activation limit RPC already exists; inspect schema drift instead of replacing it';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'companies'
      and column_name = 'id' and udt_name = 'uuid' and is_nullable = 'NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'companies'
      and column_name = 'owner_id' and udt_name = 'uuid' and is_nullable = 'NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_addon_activations'
      and column_name = 'company_id' and udt_name = 'uuid' and is_nullable = 'NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_addon_activations'
      and column_name = 'addon_id' and udt_name = 'text' and is_nullable = 'NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_addon_activations'
      and column_name = 'enabled' and udt_name = 'bool' and is_nullable = 'NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_addon_activations'
      and column_name = 'updated_at' and udt_name = 'timestamptz' and is_nullable = 'NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_addon_activations'
      and column_name = 'updated_by' and udt_name = 'uuid'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.workspace_addon_activations'::regclass
      and c.contype = 'p'
      and pg_catalog.pg_get_constraintdef(c.oid, true) = 'PRIMARY KEY (company_id, addon_id)'
  ) then
    raise exception 'Addon activation schema differs from the reviewed account-quota contract';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_class c
    where c.oid = 'public.workspace_addon_activations'::regclass
      and c.relrowsecurity
  ) or not exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid = 'public.workspace_addon_activations'::regclass
      and t.tgname = 'workspace_addon_activations_set_audit'
      and not t.tgisinternal
      and t.tgenabled = 'O'
      and t.tgfoid = 'public.set_workspace_addon_activation_audit()'::regprocedure
  ) then
    raise exception 'Addon activation security prerequisites differ from the reviewed contract';
  end if;
end;
$preflight$;

create or replace function public.set_workspace_addon_activation_audit()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and (
    new.company_id is distinct from old.company_id
    or new.addon_id is distinct from old.addon_id
  ) then
    raise exception 'Workspace addon activation identity is immutable'
      using errcode = '55000';
  end if;

  new.updated_at := pg_catalog.now();
  if auth.role() is distinct from 'service_role' then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$function$;

create function public.set_workspace_addon_activation_with_limit_v1(
  p_owner_id uuid,
  p_actor_id uuid,
  p_company_id uuid,
  p_addon_id text,
  p_enabled boolean,
  p_activation_limit integer,
  p_registered_addon_ids text[],
  p_standard_addon_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  existing_enabled boolean;
  has_existing_row boolean;
  active_standard_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Trusted application server required' using errcode = '42501';
  end if;

  if p_owner_id is null or p_actor_id is distinct from p_owner_id
    or p_company_id is null or p_addon_id is null or p_enabled is null
    or p_registered_addon_ids is null or p_standard_addon_ids is null
    or (p_activation_limit is not null and p_activation_limit < 1) then
    raise exception 'Invalid addon activation request' using errcode = '22023';
  end if;

  if not (p_addon_id = any(p_registered_addon_ids))
    or exists (
      select 1 from pg_catalog.unnest(p_standard_addon_ids) as ids(standard_id)
      where not (ids.standard_id = any(p_registered_addon_ids))
    ) then
    raise exception 'Addon registry payload is invalid' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.companies c
    where c.id = p_company_id and c.owner_id = p_owner_id
  ) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('workspace-addon-activation:' || p_owner_id::text, 0)
  );

  select a.enabled into existing_enabled
  from public.workspace_addon_activations a
  where a.company_id = p_company_id and a.addon_id = p_addon_id
  for update;
  has_existing_row := found;

  if (p_enabled and has_existing_row and existing_enabled)
    or (not p_enabled and (not has_existing_row or not existing_enabled)) then
    return pg_catalog.jsonb_build_object('ok', true, 'unchanged', true, 'enabled', p_enabled);
  end if;

  if p_enabled and p_activation_limit is not null and p_addon_id = any(p_standard_addon_ids) then
    select count(*)::integer into active_standard_count
    from public.workspace_addon_activations a
    join public.companies c on c.id = a.company_id
    where c.owner_id = p_owner_id
      and a.enabled
      and a.addon_id = any(p_standard_addon_ids);

    if active_standard_count >= p_activation_limit then
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'code', 'addon_activation_limit_reached',
        'active_count', active_standard_count,
        'limit', p_activation_limit
      );
    end if;
  end if;

  insert into public.workspace_addon_activations (company_id, addon_id, enabled, updated_by)
  values (p_company_id, p_addon_id, p_enabled, p_actor_id)
  on conflict (company_id, addon_id) do update
    set enabled = excluded.enabled,
        updated_by = excluded.updated_by;

  return pg_catalog.jsonb_build_object('ok', true, 'unchanged', false, 'enabled', p_enabled);
end;
$function$;

revoke insert, update on table public.workspace_addon_activations from anon, authenticated;
revoke insert (company_id, addon_id, enabled), update (company_id, addon_id, enabled)
  on table public.workspace_addon_activations from anon, authenticated;

revoke all on function public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])
  from public, anon, authenticated;
grant execute on function public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])
  to service_role;

comment on function public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])
  is 'Atomically applies an account-wide standard-addon activation limit; callable only by the authenticated application server service role.';
