-- Persist an explicit account-owner choice when active addons exceed a newly
-- reduced entitlement. Activation rows remain unchanged; this table only gates
-- operational writes. Apply to an isolated database first; production approval
-- and deployment are separate steps.

do $preflight$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.app_access') is null
    or to_regclass('public.billing_subscriptions') is null
    or to_regclass('public.admin_accounts') is null
    or to_regclass('public.workspace_addon_activations') is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])') is null then
    raise exception 'Addon entitlement prerequisites are missing; inspect schema before applying this migration';
  end if;

  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'companies' and column_name = 'id' and udt_name = 'uuid' and is_nullable = 'NO')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'companies' and column_name = 'owner_id' and udt_name = 'uuid' and is_nullable = 'NO')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'admin_accounts' and column_name = 'user_id' and udt_name = 'uuid' and is_nullable = 'NO')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_access' and column_name = 'company_id' and udt_name = 'uuid' and is_nullable = 'NO')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_access' and column_name = 'tier' and udt_name = 'text')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_access' and column_name = 'manual_override' and udt_name = 'bool')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_access' and column_name = 'active' and udt_name = 'bool')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'app_access' and column_name = 'expires_at' and udt_name = 'timestamptz')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'company_id' and udt_name = 'uuid' and is_nullable = 'NO')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'plan' and udt_name = 'text')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'status' and udt_name = 'text')
    or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'current_period_end' and udt_name = 'timestamptz') then
    raise exception 'Account entitlement columns differ from the repository model';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.billing_subscriptions'::regclass and c.contype = 'u'
      and pg_catalog.pg_get_constraintdef(c.oid, true) = 'UNIQUE (provider, provider_subscription_id)'
  ) then
    raise exception 'Billing subscription provider identity is not uniquely constrained';
  end if;

  if to_regclass('public.workspace_addon_entitlement_selections') is not null then
    raise exception 'Addon entitlement selection table already exists; inspect schema drift';
  end if;
  if exists (
    select 1 from pg_catalog.pg_trigger
    where tgname in ('billing_subscriptions_lock_addon_entitlement', 'app_access_lock_addon_entitlement')
      and not tgisinternal
  ) then
    raise exception 'Addon entitlement serialization trigger already exists; inspect schema drift';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = 'public.cash_book_assert_access(uuid,boolean)'::regprocedure
      and p.prorettype = 'void'::regtype and p.prosecdef
  ) then
    raise exception 'Kassenbuch access helper differs from the verified security-definer contract';
  end if;
end;
$preflight$;

do $billing_columns$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'billing_subscriptions'
      and column_name = 'provider_price_id' and data_type <> 'text'
  ) or exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'billing_subscriptions'
      and column_name = 'provider_event_at' and data_type <> 'timestamp with time zone'
  ) then
    raise exception 'Billing subscription version columns have incompatible types';
  end if;
  if not exists (
    select 1 from information_schema.columns where table_schema = 'public'
      and table_name = 'billing_subscriptions' and column_name = 'provider_price_id'
  ) then
    alter table public.billing_subscriptions add column provider_price_id text;
  end if;
  if not exists (
    select 1 from information_schema.columns where table_schema = 'public'
      and table_name = 'billing_subscriptions' and column_name = 'provider_event_at'
  ) then
    alter table public.billing_subscriptions add column provider_event_at timestamptz;
  end if;
end;
$billing_columns$;

create table public.workspace_addon_entitlement_selections (
  owner_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  addon_id text not null,
  selected_at timestamptz not null default now(),
  primary key (owner_id, company_id, addon_id),
  constraint workspace_addon_entitlement_selections_addon_id_check
    check (addon_id ~ '^[a-z0-9][a-z0-9-]{0,79}$')
);

create index workspace_addon_entitlement_selections_company_idx
  on public.workspace_addon_entitlement_selections(company_id, addon_id);

create table public.workspace_addon_entitlement_selection_state (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  selected_at timestamptz not null default now(),
  selected_limit integer not null check (selected_limit > 0)
);

alter table public.workspace_addon_entitlement_selections enable row level security;
alter table public.workspace_addon_entitlement_selection_state enable row level security;
revoke all on table public.workspace_addon_entitlement_selections from public, anon, authenticated;
revoke all on table public.workspace_addon_entitlement_selection_state from public, anon, authenticated;
grant select on table public.workspace_addon_entitlement_selections to authenticated;
grant select on table public.workspace_addon_entitlement_selection_state to authenticated;
grant select, insert, update, delete on table public.workspace_addon_entitlement_selections to service_role;
grant select, insert, update, delete on table public.workspace_addon_entitlement_selection_state to service_role;

create policy workspace_addon_entitlement_selections_owner_select
  on public.workspace_addon_entitlement_selections for select to authenticated
  using (owner_id = auth.uid() and exists (
    select 1 from public.companies c
    where c.id = workspace_addon_entitlement_selections.company_id and c.owner_id = auth.uid()
  ));

create policy workspace_addon_entitlement_selection_state_owner_select
  on public.workspace_addon_entitlement_selection_state for select to authenticated
  using (owner_id = auth.uid());

create function public.lock_account_addon_entitlement_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account_owner_id uuid;
begin
  select c.owner_id into account_owner_id
  from public.companies c
  where c.id = new.company_id;

  if account_owner_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('workspace-addon-activation:' || account_owner_id::text, 0)
    );
  end if;
  return new;
end;
$function$;

revoke all on function public.lock_account_addon_entitlement_v1() from public, anon, authenticated;

create trigger billing_subscriptions_lock_addon_entitlement
before insert or update of plan, status, current_period_end on public.billing_subscriptions
for each row execute function public.lock_account_addon_entitlement_v1();

create trigger app_access_lock_addon_entitlement
before insert or update of tier, active, expires_at, manual_override on public.app_access
for each row execute function public.lock_account_addon_entitlement_v1();

create function public.get_standard_addon_activation_limit_v1(p_owner_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  effective_plan text;
  effective_status text;
begin
  if p_owner_id is null then
    raise exception 'Account owner is required' using errcode = '22023';
  end if;

  if exists (select 1 from public.admin_accounts a where a.user_id = p_owner_id) then
    return null;
  end if;

  select aa.tier into effective_plan
  from public.app_access aa
  join public.companies c on c.id = aa.company_id
  where c.owner_id = p_owner_id and aa.manual_override and aa.active
    and aa.tier in ('starter', 'pro', 'business')
    and (aa.expires_at is null or aa.expires_at > pg_catalog.now())
  order by case aa.tier when 'business' then 3 when 'pro' then 2 when 'starter' then 1 else 0 end desc
  limit 1;

  if effective_plan is not null then
    effective_status := 'manual';
  else
    select bs.plan, bs.status into effective_plan, effective_status
    from public.billing_subscriptions bs
    join public.companies c on c.id = bs.company_id
    where c.owner_id = p_owner_id
      and bs.status in ('trialing', 'active')
      and (bs.current_period_end is null or bs.current_period_end > pg_catalog.now())
    order by
      case bs.plan when 'business' then 3 when 'pro' then 2 when 'starter' then 1 else 0 end desc,
      case
        when bs.status = 'active' and bs.plan in ('pro', 'business') then 100
        when bs.status = 'trialing' then 2
        when bs.status = 'active' and bs.plan = 'starter' then 1
        else 0
      end desc,
      bs.current_period_end desc nulls first
    limit 1;
  end if;

  if effective_plan is null then
    select aa.tier into effective_plan
    from public.app_access aa
    join public.companies c on c.id = aa.company_id
    where c.owner_id = p_owner_id and not aa.manual_override and aa.active
      and aa.tier in ('starter', 'pro', 'business')
      and (aa.expires_at is null or aa.expires_at > pg_catalog.now())
    order by case aa.tier when 'business' then 3 when 'pro' then 2 when 'starter' then 1 else 0 end desc
    limit 1;
  end if;

  if effective_status = 'trialing' then return 2; end if;
  if effective_plan in ('pro', 'business') then return null; end if;
  return 1;
end;
$function$;

revoke all on function public.get_standard_addon_activation_limit_v1(uuid) from public, anon, authenticated;
grant execute on function public.get_standard_addon_activation_limit_v1(uuid) to service_role;

create function public.apply_billing_subscription_event_v1(
  p_company_id uuid,
  p_provider text,
  p_provider_subscription_id text,
  p_billing_customer_id uuid,
  p_provider_price_id text,
  p_plan text,
  p_status text,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_provider_event_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account_owner_id uuid;
  changed_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Trusted billing webhook required' using errcode = '42501';
  end if;
  if p_company_id is null or p_provider is null or p_provider not in ('stripe', 'paddle')
    or p_provider_subscription_id is null or p_plan is null or p_plan not in ('starter', 'pro', 'business')
    or p_status is null or p_status not in ('trialing', 'active', 'past_due', 'paused', 'cancelled', 'expired')
    or p_cancel_at_period_end is null or p_provider_event_at is null then
    raise exception 'Invalid billing subscription event' using errcode = '22023';
  end if;
  select c.owner_id into account_owner_id from public.companies c where c.id = p_company_id;
  if account_owner_id is null then raise exception 'Billing workspace not found' using errcode = '23503'; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('workspace-addon-activation:' || account_owner_id::text, 0)
  );

  insert into public.billing_subscriptions (
    company_id, provider, provider_subscription_id, billing_customer_id,
    provider_price_id, plan, status, current_period_start, current_period_end,
    cancel_at_period_end, provider_event_at, updated_at
  ) values (
    p_company_id, p_provider, p_provider_subscription_id, p_billing_customer_id,
    p_provider_price_id, p_plan, p_status, p_current_period_start, p_current_period_end,
    p_cancel_at_period_end, p_provider_event_at, pg_catalog.now()
  )
  on conflict (provider, provider_subscription_id) do update set
    company_id = excluded.company_id,
    billing_customer_id = excluded.billing_customer_id,
    provider_price_id = excluded.provider_price_id,
    plan = excluded.plan,
    status = excluded.status,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    provider_event_at = excluded.provider_event_at,
    updated_at = pg_catalog.now()
  where public.billing_subscriptions.provider_event_at is null
     or excluded.provider_event_at >= public.billing_subscriptions.provider_event_at
  returning id into changed_id;

  return pg_catalog.jsonb_build_object('ok', true, 'applied', changed_id is not null);
end;
$function$;

revoke all on function public.apply_billing_subscription_event_v1(uuid,text,text,uuid,text,text,text,timestamptz,timestamptz,boolean,timestamptz)
  from public, anon, authenticated;
grant execute on function public.apply_billing_subscription_event_v1(uuid,text,text,uuid,text,text,text,timestamptz,timestamptz,boolean,timestamptz)
  to service_role;

create function public.set_workspace_addon_entitlement_selection_v1(
  p_owner_id uuid,
  p_actor_id uuid,
  p_standard_addon_ids text[],
  p_selected jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  effective_limit integer;
  selected_count integer;
  active_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Trusted application server required' using errcode = '42501';
  end if;
  if p_owner_id is null or p_actor_id is distinct from p_owner_id
    or p_standard_addon_ids is null or p_selected is null
    or pg_catalog.jsonb_typeof(p_selected) <> 'array' then
    raise exception 'Invalid addon entitlement selection' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('workspace-addon-activation:' || p_owner_id::text, 0)
  );
  effective_limit := public.get_standard_addon_activation_limit_v1(p_owner_id);
  if effective_limit is null then
    raise exception 'Selection is not required for an unlimited entitlement' using errcode = '22023';
  end if;

  select pg_catalog.count(*)::integer into active_count
  from public.workspace_addon_activations a
  join public.companies c on c.id = a.company_id
  where c.owner_id = p_owner_id and a.enabled and a.addon_id = any(p_standard_addon_ids);

  select pg_catalog.count(*)::integer into selected_count
  from pg_catalog.jsonb_to_recordset(p_selected) as choice(company_id uuid, addon_id text);

  if active_count <= effective_limit or selected_count > effective_limit
    or exists (
      select 1 from pg_catalog.jsonb_to_recordset(p_selected) as choice(company_id uuid, addon_id text)
      group by choice.company_id, choice.addon_id having pg_catalog.count(*) > 1
    )
    or exists (
      select 1 from pg_catalog.jsonb_to_recordset(p_selected) as choice(company_id uuid, addon_id text)
      left join public.companies c on c.id = choice.company_id and c.owner_id = p_owner_id
      left join public.workspace_addon_activations a
        on a.company_id = choice.company_id and a.addon_id = choice.addon_id and a.enabled
      where c.id is null or a.company_id is null or not (choice.addon_id = any(p_standard_addon_ids))
    ) then
    raise exception 'Addon selection is stale, invalid, or exceeds the current entitlement' using errcode = '22023';
  end if;

  delete from public.workspace_addon_entitlement_selections s where s.owner_id = p_owner_id;
  insert into public.workspace_addon_entitlement_selections(owner_id, company_id, addon_id)
  select p_owner_id, choice.company_id, choice.addon_id
  from pg_catalog.jsonb_to_recordset(p_selected) as choice(company_id uuid, addon_id text);

  insert into public.workspace_addon_entitlement_selection_state(owner_id, selected_limit)
  values (p_owner_id, effective_limit)
  on conflict (owner_id) do update set selected_at = pg_catalog.now(), selected_limit = excluded.selected_limit;

  return pg_catalog.jsonb_build_object('ok', true, 'selected', selected_count, 'limit', effective_limit);
end;
$function$;

revoke all on function public.set_workspace_addon_entitlement_selection_v1(uuid,uuid,text[],jsonb)
  from public, anon, authenticated;
grant execute on function public.set_workspace_addon_entitlement_selection_v1(uuid,uuid,text[],jsonb)
  to service_role;

-- Recompute the quota after taking the same owner lock used for activation.
create or replace function public.set_workspace_addon_activation_with_limit_v1(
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
  effective_limit integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Trusted application server required' using errcode = '42501';
  end if;
  if p_owner_id is null or p_actor_id is distinct from p_owner_id
    or p_company_id is null or p_addon_id is null or p_enabled is null
    or p_registered_addon_ids is null or p_standard_addon_ids is null then
    raise exception 'Invalid addon activation request' using errcode = '22023';
  end if;
  if not (p_addon_id = any(p_registered_addon_ids))
    or exists (select 1 from pg_catalog.unnest(p_standard_addon_ids) as ids(id) where not ids.id = any(p_registered_addon_ids)) then
    raise exception 'Addon registry payload is invalid' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.owner_id = p_owner_id) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('workspace-addon-activation:' || p_owner_id::text, 0)
  );
  effective_limit := public.get_standard_addon_activation_limit_v1(p_owner_id);
  select a.enabled into existing_enabled from public.workspace_addon_activations a
  where a.company_id = p_company_id and a.addon_id = p_addon_id for update;
  has_existing_row := found;

  if (p_enabled and has_existing_row and existing_enabled)
    or (not p_enabled and (not has_existing_row or not existing_enabled)) then
    return pg_catalog.jsonb_build_object('ok', true, 'unchanged', true, 'enabled', p_enabled);
  end if;

  if p_enabled and effective_limit is not null and p_addon_id = any(p_standard_addon_ids) then
    select pg_catalog.count(*)::integer into active_standard_count
    from public.workspace_addon_activations a join public.companies c on c.id = a.company_id
    where c.owner_id = p_owner_id and a.enabled and a.addon_id = any(p_standard_addon_ids);
    if active_standard_count >= effective_limit then
      return pg_catalog.jsonb_build_object('ok', false, 'code', 'addon_activation_limit_reached',
        'active_count', active_standard_count, 'limit', effective_limit);
    end if;
  end if;

  delete from public.workspace_addon_entitlement_selections s where s.owner_id = p_owner_id;
  delete from public.workspace_addon_entitlement_selection_state s where s.owner_id = p_owner_id;

  insert into public.workspace_addon_activations(company_id, addon_id, enabled, updated_by)
  values (p_company_id, p_addon_id, p_enabled, p_actor_id)
  on conflict (company_id, addon_id) do update set enabled = excluded.enabled, updated_by = excluded.updated_by;
  return pg_catalog.jsonb_build_object('ok', true, 'unchanged', false, 'enabled', p_enabled);
end;
$function$;

revoke all on function public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])
  from public, anon, authenticated;
grant execute on function public.set_workspace_addon_activation_with_limit_v1(uuid,uuid,uuid,text,boolean,integer,text[],text[])
  to service_role;

-- Preserve read access after restrictions; deny only write-capable Kassenbuch
-- operations until this activation is explicitly selected within the limit.
create or replace function public.cash_book_assert_access(p_company_id uuid, p_require_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  addon_enabled boolean;
  account_owner_id uuid;
  activation_limit integer;
  active_standard_count integer;
  selected_limit integer;
begin
  if p_require_enabled is null then raise exception 'Addon access mode is required' using errcode = '22023'; end if;
  select c.owner_id into account_owner_id from public.companies c
  where c.id = p_company_id and c.owner_id = auth.uid();
  if account_owner_id is null then raise exception 'Workspace access denied' using errcode = '42501'; end if;

  if p_require_enabled then
    perform pg_catalog.pg_advisory_xact_lock_shared(
      pg_catalog.hashtextextended('workspace-addon-activation:' || account_owner_id::text, 0)
    );
  end if;

  if p_require_enabled then
    select a.enabled into addon_enabled from public.workspace_addon_activations a
    where a.company_id = p_company_id and a.addon_id = 'kassenbuch-de' for share;
  else
    select a.enabled into addon_enabled from public.workspace_addon_activations a
    where a.company_id = p_company_id and a.addon_id = 'kassenbuch-de';
  end if;
  if not found then raise exception 'Kassenbuch addon is not activated for this workspace' using errcode = '42501'; end if;
  if p_require_enabled and not addon_enabled then raise exception 'Kassenbuch addon is disabled for this workspace' using errcode = '42501'; end if;

  if p_require_enabled then
    activation_limit := public.get_standard_addon_activation_limit_v1(account_owner_id);
    if activation_limit is not null then
      select pg_catalog.count(*)::integer into active_standard_count
      from public.workspace_addon_activations a join public.companies c on c.id = a.company_id
      where c.owner_id = account_owner_id and a.enabled and a.addon_id = 'kassenbuch-de';
      if active_standard_count > activation_limit then
        select s.selected_limit into selected_limit
        from public.workspace_addon_entitlement_selection_state s
        where s.owner_id = account_owner_id
        for share;
        if not found or selected_limit is distinct from activation_limit then
          raise exception 'Addon entitlement selection required' using errcode = '42501';
        end if;
        if not exists (
          select 1 from public.workspace_addon_entitlement_selections s
          where s.owner_id = account_owner_id and s.company_id = p_company_id
            and s.addon_id = 'kassenbuch-de'
        ) then
          raise exception 'Addon restricted by current entitlement' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;
end;
$function$;

comment on table public.workspace_addon_entitlement_selections is
  'Explicit account-owner choices for operational addon access when active addons exceed the current entitlement; activation and addon data are preserved.';

comment on function public.cash_book_assert_access(uuid, boolean) is
  'Checks workspace ownership, addon activation and current account entitlement; write operations share-lock entitlement state and require explicit selection when over limit.';
