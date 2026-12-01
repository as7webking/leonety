-- PREPARED: additive cash-register metadata and safe management RPCs.
-- Apply only after 20261128110000.sql and 20261128120000.sql in an isolated
-- database first. Do not execute against production without separate approval.

do $preflight$
begin
  if to_regclass('public.cash_book_registers') is null
    or to_regclass('public.cash_book_entries') is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is null then
    raise exception 'Kassenbuch foundation is missing; apply and verify the prerequisite migrations first';
  end if;

  if (select count(*) from pg_catalog.pg_attribute
      where attrelid = 'public.cash_book_registers'::regclass and attnum > 0 and not attisdropped) <> 7
    or exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_registers' and column_name = 'description'
    ) then
    raise exception 'Cash-register schema drift detected; inspect existing columns before applying this migration';
  end if;

  if exists (
    select 1
    from (values
      ('id', 'uuid', 'NO'),
      ('company_id', 'uuid', 'NO'),
      ('name', 'text', 'NO'),
      ('currency', 'text', 'NO'),
      ('active', 'bool', 'NO'),
      ('created_at', 'timestamptz', 'NO'),
      ('created_by', 'uuid', 'NO')
    ) as expected(column_name, udt_name, is_nullable)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'cash_book_registers'
        and c.column_name = expected.column_name
        and c.udt_name = expected.udt_name
        and c.is_nullable = expected.is_nullable
    )
  ) then
    raise exception 'Cash-register column definitions differ from the prepared migration contract';
  end if;

  if not exists (
      select 1 from pg_catalog.pg_class
      where oid = 'public.cash_book_registers'::regclass and relrowsecurity
    ) or not exists (
      select 1 from pg_catalog.pg_class
      where oid = 'public.cash_book_entries'::regclass and relrowsecurity
    ) or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = 'public.cash_book_entries'::regclass
        and not t.tgisinternal and t.tgname = 'cash_book_entries_append_only' and t.tgenabled <> 'D'
    ) or has_table_privilege('authenticated', 'public.cash_book_registers', 'UPDATE')
      or has_table_privilege('authenticated', 'public.cash_book_entries', 'INSERT')
      or has_table_privilege('authenticated', 'public.cash_book_entries', 'UPDATE')
      or has_table_privilege('authenticated', 'public.cash_book_entries', 'DELETE') then
    raise exception 'Kassenbuch RLS or append-only protections differ from the reviewed foundation';
  end if;

  if to_regprocedure('public.cash_book_create_register_details_v1(uuid,text,text,text)') is not null
    or to_regprocedure('public.cash_book_update_register_v1(uuid,uuid,text,text,text)') is not null
    or to_regprocedure('public.cash_book_get_register_balances_v1(uuid)') is not null then
    raise exception 'Cash-register management RPC already exists; inspect schema drift before applying this migration';
  end if;

  if exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid = 'public.cash_book_entries'::regclass
      and not t.tgisinternal and t.tgname = 'cash_book_entries_require_opening_first'
  ) then
    raise exception 'Opening-first cash-book trigger already exists; inspect schema drift before applying this migration';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid = 'public.cash_book_registers'::regclass
      and not t.tgisinternal and t.tgname = 'cash_book_registers_identity'
      and t.tgenabled <> 'D'
      and t.tgfoid = to_regprocedure('public.cash_book_guard_register_identity()')
  ) then
    raise exception 'Expected cash-register identity trigger is missing or disabled';
  end if;
end;
$preflight$;

alter table public.cash_book_registers
  add column description text not null default ''
    check (length(btrim(description)) <= 2000);

create or replace function public.cash_book_guard_register_identity()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.id is distinct from old.id
    or new.company_id is distinct from old.company_id
    or new.created_at is distinct from old.created_at
    or new.created_by is distinct from old.created_by then
    raise exception 'Cash-register identity fields are immutable' using errcode = '55000';
  end if;

  if new.currency is distinct from old.currency and exists (
    select 1 from public.cash_book_entries e
    where e.company_id = old.company_id and e.register_id = old.id
  ) then
    raise exception 'Cash-register currency cannot change after a posting' using errcode = '55000';
  end if;

  return new;
end;
$function$;

create function public.cash_book_create_register_details_v1(
  p_company_id uuid,
  p_name text,
  p_description text,
  p_currency text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  new_register_id uuid;
  actor_id uuid := auth.uid();
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if p_name is null or length(btrim(p_name)) not between 1 and 120
    or p_description is null or length(btrim(p_description)) > 2000
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid cash-register details' using errcode = '22023';
  end if;

  insert into public.cash_book_registers (company_id, name, description, currency, created_by)
  values (p_company_id, btrim(p_name), btrim(p_description), upper(btrim(p_currency)), actor_id)
  returning id into new_register_id;
  return new_register_id;
end;
$function$;

create function public.cash_book_update_register_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_name text,
  p_description text,
  p_currency text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_currency text;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if p_name is null or length(btrim(p_name)) not between 1 and 120
    or p_description is null or length(btrim(p_description)) > 2000
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid cash-register details' using errcode = '22023';
  end if;

  select r.currency into old_currency
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then
    raise exception 'Cash register not found' using errcode = 'P0002';
  end if;

  if upper(btrim(p_currency)) is distinct from old_currency and exists (
    select 1 from public.cash_book_entries e
    where e.company_id = p_company_id and e.register_id = p_register_id
  ) then
    raise exception 'Cash-register currency cannot change after a posting' using errcode = '55000';
  end if;

  update public.cash_book_registers
  set name = btrim(p_name), description = btrim(p_description), currency = upper(btrim(p_currency))
  where company_id = p_company_id and id = p_register_id;
end;
$function$;

create function public.cash_book_get_register_balances_v1(p_company_id uuid)
returns table (
  register_id uuid,
  opening_date date,
  closing_balance_minor text,
  has_entries boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.cash_book_assert_access(p_company_id, false);
  return query
  select r.id,
    min(e.entry_date) filter (where e.entry_kind = 'opening'),
    coalesce(sum(
      case
        when e.id is null then 0::numeric
        when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
        when e.entry_kind = 'expense' then -e.amount_minor::numeric
        when original.entry_kind = 'expense' then e.amount_minor::numeric
        else -e.amount_minor::numeric
      end
    ), 0)::text,
    count(e.id) > 0
  from public.cash_book_registers r
  left join public.cash_book_entries e
    on e.company_id = r.company_id and e.register_id = r.id
  left join public.cash_book_entries original
    on original.company_id = e.company_id
    and original.register_id = e.register_id
    and original.id = e.reverses_entry_id
  where r.company_id = p_company_id
  group by r.id, r.created_at
  order by r.created_at, r.id;
end;
$function$;

create function public.cash_book_require_opening_first()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.entry_kind <> 'opening' and not exists (
    select 1 from public.cash_book_entries e
    where e.company_id = new.company_id and e.register_id = new.register_id
  ) then
    raise exception 'The confirmed opening balance must be the first register entry' using errcode = '23514';
  end if;
  return new;
end;
$function$;

create trigger cash_book_entries_require_opening_first
before insert on public.cash_book_entries
for each row execute function public.cash_book_require_opening_first();

revoke all on function public.cash_book_create_register_details_v1(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.cash_book_update_register_v1(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.cash_book_get_register_balances_v1(uuid) from public, anon, authenticated;
revoke all on function public.cash_book_require_opening_first() from public, anon, authenticated;
grant execute on function public.cash_book_create_register_details_v1(uuid, text, text, text) to authenticated;
grant execute on function public.cash_book_update_register_v1(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.cash_book_get_register_balances_v1(uuid) to authenticated;

comment on column public.cash_book_registers.description is
  'Optional register description. Opening date and opening balance remain represented by the immutable confirmed opening ledger entry.';
comment on function public.cash_book_update_register_v1(uuid, uuid, text, text, text) is
  'Updates register metadata for its workspace owner; database trigger blocks currency changes after the first ledger entry.';
comment on function public.cash_book_get_register_balances_v1(uuid) is
  'Returns register-local currency balances derived from ledger entries; access remains available for an installed but deactivated addon.';
