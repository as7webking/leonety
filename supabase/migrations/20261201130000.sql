-- PREPARED: cash-book posting metadata, period closure and date guards.
-- Apply only after 20261128110000.sql, 20261128120000.sql and
-- 20261201120000.sql have been reviewed and tested in an isolated database.
-- Never apply to production without separate approval and schema verification.

do $preflight$
declare
  registers_table regclass := to_regclass('public.cash_book_registers');
  entries_table regclass := to_regclass('public.cash_book_entries');
begin
  if registers_table is null
    or entries_table is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is null
    or to_regprocedure('public.cash_book_post_entry_v1(uuid,uuid,text,date,bigint,text,text,text,boolean)') is null
    or to_regprocedure('public.cash_book_correct_entry_v1(uuid,uuid,uuid,date,text,bigint,text,text,text,text)') is null then
    raise exception 'Kassenbuch foundation is incomplete; inspect prerequisites before applying this migration';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)')
      and p.prosecdef
      and p.prosrc ilike '%sum(signed_minor) over%'
      and p.prosrc ilike '%balance_minor < 0%'
  ) then
    raise exception 'Cash-book balance guard differs from the reviewed implementation';
  end if;

  if (select count(*) from pg_catalog.pg_attribute
      where attrelid = registers_table and attnum > 0 and not attisdropped) <> 8
    or (select count(*) from pg_catalog.pg_attribute
      where attrelid = entries_table and attnum > 0 and not attisdropped) <> 14
    or exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_entries'
        and column_name = 'receipt_number'
    )
    or exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_registers'
        and column_name in ('closed_through_date', 'period_closed_at', 'period_closed_by', 'period_close_key')
    ) then
    raise exception 'Kassenbuch schema drift detected; inspect before applying this migration';
  end if;

  if not exists (
      select 1 from pg_catalog.pg_class where oid = registers_table and relrowsecurity
    ) or not exists (
      select 1 from pg_catalog.pg_class where oid = entries_table and relrowsecurity
    ) or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = entries_table and not t.tgisinternal
        and t.tgname = 'cash_book_entries_append_only' and t.tgenabled <> 'D'
        and t.tgfoid = to_regprocedure('public.cash_book_guard_entry_append_only()')
    ) or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = entries_table and not t.tgisinternal
        and t.tgname = 'cash_book_entries_require_opening_first' and t.tgenabled <> 'D'
        and t.tgfoid = to_regprocedure('public.cash_book_require_opening_first()')
    ) or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = registers_table and not t.tgisinternal
        and t.tgname = 'cash_book_registers_identity' and t.tgenabled <> 'D'
        and t.tgfoid = to_regprocedure('public.cash_book_guard_register_identity()')
    ) or has_table_privilege('anon', 'public.cash_book_registers', 'INSERT')
      or has_table_privilege('anon', 'public.cash_book_registers', 'UPDATE')
      or has_table_privilege('anon', 'public.cash_book_registers', 'DELETE')
      or has_table_privilege('authenticated', 'public.cash_book_registers', 'INSERT')
      or has_table_privilege('authenticated', 'public.cash_book_registers', 'UPDATE')
      or has_table_privilege('authenticated', 'public.cash_book_registers', 'DELETE')
      or has_table_privilege('anon', 'public.cash_book_entries', 'INSERT')
      or has_table_privilege('anon', 'public.cash_book_entries', 'UPDATE')
      or has_table_privilege('anon', 'public.cash_book_entries', 'DELETE')
      or has_table_privilege('authenticated', 'public.cash_book_entries', 'INSERT')
      or has_table_privilege('authenticated', 'public.cash_book_entries', 'UPDATE')
      or has_table_privilege('authenticated', 'public.cash_book_entries', 'DELETE')
      or has_table_privilege('service_role', 'public.cash_book_registers', 'INSERT')
      or has_table_privilege('service_role', 'public.cash_book_registers', 'UPDATE')
      or has_table_privilege('service_role', 'public.cash_book_registers', 'DELETE')
      or has_table_privilege('service_role', 'public.cash_book_entries', 'INSERT')
      or has_table_privilege('service_role', 'public.cash_book_entries', 'UPDATE')
      or has_table_privilege('service_role', 'public.cash_book_entries', 'DELETE')
      or exists (
        select 1 from information_schema.column_privileges cp
        where cp.table_schema = 'public'
          and cp.table_name in ('cash_book_registers', 'cash_book_entries')
          and cp.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
          and cp.privilege_type in ('INSERT', 'UPDATE', 'DELETE')
      ) then
    raise exception 'Kassenbuch append-only protections or grants differ from the reviewed foundation';
  end if;

  if to_regprocedure('public.cash_book_post_entry_v2(uuid,uuid,text,date,bigint,text,text,text,text,boolean)') is not null
    or to_regprocedure('public.cash_book_correct_entry_v2(uuid,uuid,uuid,date,text,bigint,text,text,text,text,text)') is not null
    or to_regprocedure('public.cash_book_close_period_v1(uuid,uuid,date,text)') is not null
    or to_regprocedure('public.cash_book_validate_entry_date()') is not null then
    raise exception 'Cash-book v2 or date-guard objects already exist; inspect schema drift';
  end if;
end;
$preflight$;

alter table public.cash_book_entries
  add column receipt_number text check (receipt_number is null or length(btrim(receipt_number)) between 1 and 120);

alter table public.cash_book_registers
  add column closed_through_date date,
  add column period_closed_at timestamptz,
  add column period_closed_by uuid,
  add column period_close_key text;

alter table public.cash_book_registers
  add constraint cash_book_registers_period_closure_shape check (
    (closed_through_date is null and period_closed_at is null and period_closed_by is null and period_close_key is null)
    or (closed_through_date is not null and period_closed_at is not null and period_closed_by is not null
      and period_close_key is not null and length(btrim(period_close_key)) between 1 and 180)
  );

create function public.cash_book_validate_entry_date()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  opening_date date;
  closed_through date;
begin
  select min(e.entry_date) filter (where e.entry_kind = 'opening'), r.closed_through_date
    into opening_date, closed_through
  from public.cash_book_registers r
  left join public.cash_book_entries e
    on e.company_id = r.company_id and e.register_id = r.id
  where r.company_id = new.company_id and r.id = new.register_id
  group by r.closed_through_date;
  if not found then
    raise exception 'Cash register not found' using errcode = 'P0002';
  end if;

  if new.entry_kind = 'opening' then
    if opening_date is not null then
      raise exception 'Opening balance already exists' using errcode = '23505';
    end if;
    return new;
  end if;

  if new.entry_kind = 'reversal' and exists (
    select 1 from public.cash_book_entries original
    where original.company_id = new.company_id and original.register_id = new.register_id
      and original.id = new.reverses_entry_id and original.entry_kind = 'opening'
  ) then
    raise exception 'Opening balances cannot be corrected as cash movements' using errcode = '22023';
  end if;

  if closed_through is not null and new.entry_date <= closed_through then
    raise exception 'Cash-book entry date is in a closed period' using errcode = '55000';
  end if;

  if opening_date is null then
    if exists (
      select 1 from public.cash_book_entries e
      where e.company_id = new.company_id and e.register_id = new.register_id
    ) then
      return new;
    end if;
    raise exception 'Record and confirm the opening balance before cash movements' using errcode = '23514';
  end if;
  if new.entry_date < opening_date then
    raise exception 'Cash-book entry cannot predate the confirmed opening balance' using errcode = '23514';
  end if;
  return new;
end;
$function$;

create trigger cash_book_entries_validate_date
before insert on public.cash_book_entries
for each row execute function public.cash_book_validate_entry_date();

create or replace function public.cash_book_assert_nonnegative(p_company_id uuid, p_register_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  has_negative_balance boolean;
  has_out_of_range_balance boolean;
begin
  with signed_entries as (
    select e.id, e.entry_date, e.entry_kind, e.created_at,
      case
        when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
        when e.entry_kind = 'expense' then -e.amount_minor::numeric
        when original.entry_kind = 'expense' then e.amount_minor::numeric
        else -e.amount_minor::numeric
      end as signed_minor
    from public.cash_book_entries e
    left join public.cash_book_entries original
      on original.company_id = e.company_id and original.register_id = e.register_id
      and original.id = e.reverses_entry_id
    where e.company_id = p_company_id and e.register_id = p_register_id
  ), balances as (
    select sum(signed_minor) over (
      order by entry_date, case when entry_kind = 'opening' then 0 else 1 end, created_at, id
      rows between unbounded preceding and current row
    ) as balance_minor
    from signed_entries
  )
  select exists (select 1 from balances where balance_minor < 0),
    exists (select 1 from balances where balance_minor > 9007199254740991::numeric)
    into has_negative_balance, has_out_of_range_balance;

  if has_negative_balance then
    raise exception 'Posting would create a negative chronological cash balance' using errcode = '23514';
  end if;
  if has_out_of_range_balance then
    raise exception 'Chronological balance is out-of-range for exact application arithmetic' using errcode = '23514';
  end if;
end;
$function$;

create function public.cash_book_post_entry_v2(
  p_company_id uuid,
  p_register_id uuid,
  p_entry_kind text,
  p_entry_date date,
  p_amount_minor bigint,
  p_description text,
  p_receipt_number text,
  p_receipt_reference text,
  p_idempotency_key text,
  p_opening_confirmed boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  register_active boolean;
  closed_through date;
  prior public.cash_book_entries%rowtype;
  inserted_id uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.active, r.closed_through_date into register_active, closed_through
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;

  if p_entry_kind is null or p_entry_kind not in ('opening', 'income', 'expense')
    or p_entry_date is null or p_amount_minor is null or p_amount_minor < 0
    or p_amount_minor > 9007199254740991
    or (p_entry_kind <> 'opening' and p_amount_minor = 0)
    or (p_entry_kind = 'opening' and not coalesce(p_opening_confirmed, false))
    or (p_entry_kind <> 'opening' and coalesce(p_opening_confirmed, false))
    or p_description is null or length(btrim(p_description)) not between 1 and 2000
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 200
    or (p_receipt_number is not null and length(btrim(p_receipt_number)) not between 1 and 120)
    or (p_receipt_reference is not null and length(p_receipt_reference) > 500) then
    raise exception 'Invalid cash-book posting details' using errcode = '22023';
  end if;

  select e.* into prior from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id
    and e.idempotency_key = btrim(p_idempotency_key);
  if found then
    if prior.entry_kind = p_entry_kind and prior.entry_date = p_entry_date
      and prior.amount_minor = p_amount_minor and prior.description = btrim(p_description)
      and prior.receipt_number is not distinct from nullif(btrim(p_receipt_number), '')
      and prior.receipt_reference is not distinct from nullif(btrim(p_receipt_reference), '')
      and prior.opening_confirmed = coalesce(p_opening_confirmed, false) and prior.created_by = actor_id then
      return prior.id;
    end if;
    raise exception 'Idempotency key was already used for a different posting' using errcode = '23505';
  end if;
  if not register_active then raise exception 'Cash register is inactive' using errcode = '55000'; end if;
  if p_entry_kind = 'opening' and exists (
    select 1 from public.cash_book_entries e where e.company_id = p_company_id and e.register_id = p_register_id
  ) then raise exception 'Opening balance must be the first register entry' using errcode = '23505'; end if;

  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor, description,
    receipt_number, receipt_reference, created_by, idempotency_key, opening_confirmed
  ) values (
    p_company_id, p_register_id, p_entry_kind, p_entry_date, p_amount_minor, btrim(p_description),
    nullif(btrim(p_receipt_number), ''), nullif(btrim(p_receipt_reference), ''), actor_id,
    btrim(p_idempotency_key), coalesce(p_opening_confirmed, false)
  ) returning id into inserted_id;
  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  return inserted_id;
end;
$function$;

create function public.cash_book_correct_entry_v2(
  p_company_id uuid,
  p_register_id uuid,
  p_original_entry_id uuid,
  p_correction_date date,
  p_replacement_kind text,
  p_replacement_amount_minor bigint,
  p_replacement_description text,
  p_receipt_number text,
  p_receipt_reference text,
  p_correction_reason text,
  p_idempotency_key text
)
returns table (reversal_id uuid, replacement_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  register_active boolean;
  closed_through date;
  opening_date date;
  original public.cash_book_entries%rowtype;
  prior_reversal public.cash_book_entries%rowtype;
  prior_replacement public.cash_book_entries%rowtype;
  reversal_key text;
  replacement_key text;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.active, r.closed_through_date into register_active, closed_through
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180
    or p_correction_date is null or p_replacement_kind is null
    or p_replacement_kind not in ('income', 'expense')
    or p_replacement_amount_minor is null or p_replacement_amount_minor <= 0
    or p_replacement_amount_minor > 9007199254740991
    or p_replacement_description is null or length(btrim(p_replacement_description)) not between 1 and 2000
    or p_correction_reason is null or length(btrim(p_correction_reason)) not between 1 and 2000
    or (p_receipt_number is not null and length(btrim(p_receipt_number)) not between 1 and 120)
    or (p_receipt_reference is not null and length(p_receipt_reference) > 500) then
    raise exception 'Invalid cash-book correction details' using errcode = '22023';
  end if;
  reversal_key := btrim(p_idempotency_key) || ':reversal';
  replacement_key := btrim(p_idempotency_key) || ':replacement';
  select e.* into prior_reversal from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id and e.idempotency_key = reversal_key;
  select e.* into prior_replacement from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id and e.idempotency_key = replacement_key;
  if prior_reversal.id is not null or prior_replacement.id is not null then
    if prior_reversal.id is null or prior_replacement.id is null then
      raise exception 'Partial correction idempotency state requires review' using errcode = '23505';
    end if;
    if prior_reversal.reverses_entry_id = p_original_entry_id
      and prior_reversal.entry_date = p_correction_date
      and prior_reversal.created_by = actor_id
      and prior_reversal.correction_reason = btrim(p_correction_reason)
      and prior_replacement.entry_kind = p_replacement_kind
      and prior_replacement.entry_date = p_correction_date
      and prior_replacement.amount_minor = p_replacement_amount_minor
      and prior_replacement.description = btrim(p_replacement_description)
      and prior_replacement.receipt_number is not distinct from nullif(btrim(p_receipt_number), '')
      and prior_replacement.receipt_reference is not distinct from nullif(btrim(p_receipt_reference), '')
      and prior_replacement.created_by = actor_id then
      return query select prior_reversal.id, prior_replacement.id;
      return;
    end if;
    raise exception 'Idempotency key was already used for a different correction' using errcode = '23505';
  end if;
  if not register_active then raise exception 'Cash register is inactive' using errcode = '55000'; end if;
  if closed_through is not null and p_correction_date <= closed_through then
    raise exception 'Correction date is in a closed period' using errcode = '55000';
  end if;

  select min(e.entry_date) filter (where e.entry_kind = 'opening') into opening_date
  from public.cash_book_entries e where e.company_id = p_company_id and e.register_id = p_register_id;
  select e.* into original from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id and e.id = p_original_entry_id for update;
  if not found then raise exception 'Original cash-book entry not found' using errcode = 'P0002'; end if;
  if original.entry_kind not in ('income', 'expense') then
    raise exception 'Only cash income or expense entries can be corrected' using errcode = '22023';
  end if;
  if p_correction_date < original.entry_date or (opening_date is not null and p_correction_date < opening_date) then
    raise exception 'Correction date cannot predate the original or opening balance' using errcode = '23514';
  end if;
  if exists (select 1 from public.cash_book_entries e
    where e.company_id = p_company_id and e.register_id = p_register_id and e.reverses_entry_id = original.id) then
    raise exception 'Entry already has a reversal' using errcode = '23505';
  end if;

  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor, description,
    created_by, idempotency_key, opening_confirmed, reverses_entry_id, correction_reason
  ) values (
    p_company_id, p_register_id, 'reversal', p_correction_date, original.amount_minor,
    left('Reversal: ' || original.description, 2000), actor_id, reversal_key, false,
    original.id, btrim(p_correction_reason)
  ) returning id into reversal_id;
  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor, description,
    receipt_number, receipt_reference, created_by, idempotency_key, opening_confirmed
  ) values (
    p_company_id, p_register_id, p_replacement_kind, p_correction_date, p_replacement_amount_minor,
    btrim(p_replacement_description), nullif(btrim(p_receipt_number), ''),
    nullif(btrim(p_receipt_reference), ''), actor_id, replacement_key, false
  ) returning id into replacement_id;
  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  return next;
end;
$function$;

create function public.cash_book_close_period_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_closed_through_date date,
  p_idempotency_key text
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  current_closed date;
  current_key text;
  current_actor uuid;
  closed_at timestamptz;
  opening_date date;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.closed_through_date, r.period_close_key, r.period_closed_by, r.period_closed_at
    into current_closed, current_key, current_actor, closed_at
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id and r.active for update;
  if not found then raise exception 'Active cash register not found' using errcode = 'P0002'; end if;
  if p_closed_through_date is null or p_idempotency_key is null
    or length(btrim(p_idempotency_key)) not between 1 and 180 then
    raise exception 'Invalid period closure details' using errcode = '22023';
  end if;
  if current_closed = p_closed_through_date and current_key = btrim(p_idempotency_key) and current_actor = actor_id then
    return closed_at;
  end if;
  if current_closed is not null and p_closed_through_date <= current_closed then
    raise exception 'Closed periods can only advance and cannot be reopened' using errcode = '55000';
  end if;
  select coalesce(min(e.entry_date) filter (where e.entry_kind = 'opening'), min(e.entry_date)) into opening_date
  from public.cash_book_entries e where e.company_id = p_company_id and e.register_id = p_register_id;
  if opening_date is null or p_closed_through_date < opening_date then
    raise exception 'Period closure must not predate the confirmed opening balance' using errcode = '23514';
  end if;
  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  closed_at := clock_timestamp();
  update public.cash_book_registers
  set closed_through_date = p_closed_through_date,
      period_closed_at = closed_at,
      period_closed_by = actor_id,
      period_close_key = btrim(p_idempotency_key)
  where company_id = p_company_id and id = p_register_id;
  return closed_at;
end;
$function$;

revoke all on function public.cash_book_validate_entry_date() from public, anon, authenticated;
revoke all on function public.cash_book_post_entry_v2(uuid, uuid, text, date, bigint, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.cash_book_correct_entry_v2(uuid, uuid, uuid, date, text, bigint, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.cash_book_close_period_v1(uuid, uuid, date, text) from public, anon, authenticated;
grant execute on function public.cash_book_post_entry_v2(uuid, uuid, text, date, bigint, text, text, text, text, boolean) to authenticated;
grant execute on function public.cash_book_correct_entry_v2(uuid, uuid, uuid, date, text, bigint, text, text, text, text, text) to authenticated;
grant execute on function public.cash_book_close_period_v1(uuid, uuid, date, text) to authenticated;

comment on column public.cash_book_entries.receipt_number is 'Optional separately recorded receipt number; the ledger posting remains immutable.';
comment on column public.cash_book_registers.closed_through_date is 'Monotonic period-close boundary; entries dated on or before it are rejected.';
comment on function public.cash_book_close_period_v1(uuid, uuid, date, text) is 'Advances a register period-close boundary atomically; it cannot be reopened.';
