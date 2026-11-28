-- PREPARED: standalone workspace-scoped Kassenbuch DE ledger foundation.
-- Apply before 20261128120000.sql. Never apply to production without a separate
-- production metadata review and explicit deployment approval.

do $preflight$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.workspace_addon_activations') is null then
    raise exception 'Kassenbuch prerequisites are missing; inspect the workspace and addon schema first';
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
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.workspace_addon_activations'::regclass
      and c.contype = 'p'
      and pg_catalog.pg_get_constraintdef(c.oid, true) = 'PRIMARY KEY (company_id, addon_id)'
  ) then
    raise exception 'Workspace or addon activation schema/uniqueness differs from the reviewed contract';
  end if;

  if to_regclass('public.cash_book_registers') is not null
    or to_regclass('public.cash_book_entries') is not null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is not null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is not null then
    raise exception 'Cash-book objects already exist; inspect schema drift instead of replacing them';
  end if;
end;
$preflight$;

create table public.cash_book_registers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 120),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  active boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  constraint cash_book_registers_company_id_id_key unique (company_id, id)
);

create table public.cash_book_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  register_id uuid not null,
  entry_kind text not null check (entry_kind in ('opening', 'income', 'expense', 'reversal')),
  entry_date date not null,
  amount_minor bigint not null check (amount_minor >= 0 and amount_minor <= 9007199254740991),
  description text not null check (length(btrim(description)) between 1 and 2000),
  receipt_reference text check (receipt_reference is null or length(receipt_reference) <= 500),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 200),
  opening_confirmed boolean not null default false,
  reverses_entry_id uuid,
  correction_reason text,
  constraint cash_book_entries_identity_key unique (company_id, register_id, id),
  constraint cash_book_entries_register_fkey
    foreign key (company_id, register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_entries_reversal_fkey
    foreign key (company_id, register_id, reverses_entry_id)
    references public.cash_book_entries(company_id, register_id, id) on delete restrict,
  constraint cash_book_entries_idempotency_key unique (company_id, register_id, idempotency_key),
  constraint cash_book_entries_kind_shape_check check (
    (entry_kind = 'opening' and opening_confirmed and reverses_entry_id is null and correction_reason is null)
    or (entry_kind in ('income', 'expense') and amount_minor > 0 and not opening_confirmed
      and reverses_entry_id is null and correction_reason is null)
    or (entry_kind = 'reversal' and amount_minor > 0 and not opening_confirmed
      and reverses_entry_id is not null and length(btrim(coalesce(correction_reason, ''))) between 1 and 2000)
  )
);

create unique index cash_book_entries_one_opening_per_register
  on public.cash_book_entries(company_id, register_id)
  where entry_kind = 'opening';
create unique index cash_book_entries_one_reversal_per_entry
  on public.cash_book_entries(company_id, register_id, reverses_entry_id)
  where reverses_entry_id is not null;
create index cash_book_entries_ledger_order
  on public.cash_book_entries(company_id, register_id, entry_date, created_at, id);

comment on table public.cash_book_registers is
  'Optional standalone physical-cash registers. Currency is fixed per register; no finance-table synchronization is performed.';
comment on column public.cash_book_entries.amount_minor is
  'Non-negative integer in the register currency minor unit; the application validates currency-specific scale without FX conversion.';
comment on table public.cash_book_entries is
  'Append-only standalone physical-cash postings; balances are derived in deterministic ledger order and are not stored.';

create function public.cash_book_assert_access(p_company_id uuid, p_require_enabled boolean)
returns boolean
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

  select a.enabled into addon_enabled
  from public.workspace_addon_activations a
  where a.company_id = p_company_id and a.addon_id = 'kassenbuch-de';
  if not found then
    raise exception 'Kassenbuch addon is not activated for this workspace' using errcode = '42501';
  end if;
  if p_require_enabled and not addon_enabled then
    raise exception 'Kassenbuch addon is disabled for this workspace' using errcode = '42501';
  end if;
  return true;
end;
$function$;

create function public.cash_book_assert_nonnegative(p_company_id uuid, p_register_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  has_negative_balance boolean;
begin
  with signed_entries as (
    select e.id, e.entry_date, e.entry_kind, e.created_at,
      case
        when e.entry_kind in ('opening', 'income') then e.amount_minor
        when e.entry_kind = 'expense' then -e.amount_minor
        when original.entry_kind = 'expense' then e.amount_minor
        else -e.amount_minor
      end as signed_minor
    from public.cash_book_entries e
    left join public.cash_book_entries original
      on original.company_id = e.company_id
      and original.register_id = e.register_id
      and original.id = e.reverses_entry_id
    where e.company_id = p_company_id and e.register_id = p_register_id
  ), balances as (
    select sum(signed_minor) over (
      order by entry_date, case when entry_kind = 'opening' then 0 else 1 end, created_at, id
      rows between unbounded preceding and current row
    ) as balance_minor
    from signed_entries
  )
  select exists (select 1 from balances where balance_minor < 0)
  into has_negative_balance;

  if has_negative_balance then
    raise exception 'Posting would create a negative chronological cash balance' using errcode = '23514';
  end if;
end;
$function$;

create function public.cash_book_guard_entry_append_only()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Cash-book postings are append-only; use a linked correction' using errcode = '55000';
end;
$function$;

create trigger cash_book_entries_append_only
before update or delete on public.cash_book_entries
for each row execute function public.cash_book_guard_entry_append_only();

create function public.cash_book_guard_register_identity()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.id is distinct from old.id
    or new.company_id is distinct from old.company_id
    or new.name is distinct from old.name
    or new.currency is distinct from old.currency
    or new.created_at is distinct from old.created_at
    or new.created_by is distinct from old.created_by then
    raise exception 'Cash-register identity is immutable' using errcode = '55000';
  end if;
  return new;
end;
$function$;

create trigger cash_book_registers_identity
before update on public.cash_book_registers
for each row execute function public.cash_book_guard_register_identity();

alter table public.cash_book_registers enable row level security;
alter table public.cash_book_entries enable row level security;

create policy cash_book_registers_owner_read
  on public.cash_book_registers for select to authenticated
  using (public.cash_book_assert_access(company_id, false));
create policy cash_book_entries_owner_read
  on public.cash_book_entries for select to authenticated
  using (public.cash_book_assert_access(company_id, false));

revoke all on table public.cash_book_registers from public, anon, authenticated, service_role;
revoke all on table public.cash_book_entries from public, anon, authenticated, service_role;
grant select on table public.cash_book_registers to authenticated;
grant select on table public.cash_book_entries to authenticated;

revoke all on function public.cash_book_assert_access(uuid, boolean) from public, anon;
revoke all on function public.cash_book_assert_nonnegative(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cash_book_guard_entry_append_only() from public, anon, authenticated;
revoke all on function public.cash_book_guard_register_identity() from public, anon, authenticated;
grant execute on function public.cash_book_assert_access(uuid, boolean) to authenticated;

comment on function public.cash_book_assert_access(uuid, boolean) is
  'Checks workspace ownership and addon installation; optionally requires enabled state for writes.';
comment on function public.cash_book_assert_nonnegative(uuid, uuid) is
  'Validates every deterministic chronological running balance for a register.';

