-- PREPARED: immutable cash counts and daily/monthly period-close history.
-- Apply only after 20261201130000.sql in an isolated database first.
-- Do not apply to production without separate approval and schema verification.

do $preflight$
declare
  registers_table regclass := to_regclass('public.cash_book_registers');
  entries_table regclass := to_regclass('public.cash_book_entries');
begin
  if registers_table is null or entries_table is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is null
    or to_regprocedure('public.cash_book_get_register_balances_v1(uuid)') is null
    or to_regprocedure('public.cash_book_close_period_v1(uuid,uuid,date,text)') is null
    or to_regprocedure('public.cash_book_post_entry_v2(uuid,uuid,text,date,bigint,text,text,text,text,boolean)') is null
    or to_regprocedure('public.cash_book_correct_entry_v2(uuid,uuid,uuid,date,text,bigint,text,text,text,text,text)') is null then
    raise exception 'Kassenbuch posting foundation is incomplete; inspect prerequisites before applying this migration';
  end if;

  if (select count(*) from pg_catalog.pg_attribute where attrelid = registers_table and attnum > 0 and not attisdropped) <> 12
    or (select count(*) from pg_catalog.pg_attribute where attrelid = entries_table and attnum > 0 and not attisdropped) <> 15
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = entries_table and not t.tgisinternal
        and t.tgname = 'cash_book_entries_validate_date' and t.tgenabled <> 'D'
    )
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = entries_table and not t.tgisinternal
        and t.tgname = 'cash_book_entries_append_only' and t.tgenabled <> 'D'
    )
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = registers_table and not t.tgisinternal
        and t.tgname = 'cash_book_registers_identity' and t.tgenabled <> 'D'
    )
    or not exists (
      select 1 from pg_catalog.pg_class c where c.oid = registers_table and c.relrowsecurity
    )
    or not exists (
      select 1 from pg_catalog.pg_class c where c.oid = entries_table and c.relrowsecurity
    ) then
    raise exception 'Kassenbuch posting schema or protections differ from the prepared migration contract';
  end if;

  if to_regclass('public.cash_book_reconciliations') is not null
    or to_regclass('public.cash_book_reconciliation_adjustments') is not null
    or to_regclass('public.cash_book_period_closures') is not null
    or to_regprocedure('public.cash_book_reconcile_v1(uuid,uuid,date,bigint,text,text,text)') is not null
    or to_regprocedure('public.cash_book_adjust_reconciliation_v1(uuid,uuid,uuid,date,text,text,text)') is not null
    or to_regprocedure('public.cash_book_close_period_v2(uuid,uuid,text,date,date,uuid,text)') is not null then
    raise exception 'Cash-book reconciliation or close-history objects already exist; inspect schema drift';
  end if;

  if has_table_privilege('anon', registers_table, 'UPDATE')
    or has_table_privilege('authenticated', registers_table, 'UPDATE')
    or has_table_privilege('service_role', registers_table, 'INSERT')
    or has_table_privilege('service_role', registers_table, 'UPDATE')
    or has_table_privilege('service_role', registers_table, 'DELETE')
    or has_table_privilege('anon', entries_table, 'INSERT')
    or has_table_privilege('authenticated', entries_table, 'INSERT')
    or has_table_privilege('anon', entries_table, 'UPDATE')
    or has_table_privilege('authenticated', entries_table, 'UPDATE')
    or has_table_privilege('service_role', entries_table, 'INSERT')
    or has_table_privilege('service_role', entries_table, 'UPDATE')
    or has_table_privilege('service_role', entries_table, 'DELETE') then
    raise exception 'Kassenbuch direct-write grants differ from the reviewed append-only model';
  end if;
end;
$preflight$;

create table public.cash_book_reconciliations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  register_id uuid not null,
  count_date date not null,
  counted_at timestamptz not null default clock_timestamp(),
  expected_balance_minor bigint not null check (expected_balance_minor between 0 and 9007199254740991),
  counted_balance_minor bigint not null check (counted_balance_minor between 0 and 9007199254740991),
  discrepancy_minor bigint not null check (discrepancy_minor between -9007199254740991 and 9007199254740991),
  notes text check (notes is null or length(btrim(notes)) <= 2000),
  discrepancy_reason text check (discrepancy_reason is null or length(btrim(discrepancy_reason)) <= 2000),
  created_by uuid not null,
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 180),
  constraint cash_book_reconciliations_scope_key unique (company_id, register_id, id),
  constraint cash_book_reconciliations_register_fkey
    foreign key (company_id, register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_reconciliations_idempotency_key
    unique (company_id, register_id, idempotency_key),
  constraint cash_book_reconciliations_difference_check
    check (discrepancy_minor = counted_balance_minor - expected_balance_minor),
  constraint cash_book_reconciliations_reason_check
    check (discrepancy_minor = 0 or length(btrim(coalesce(discrepancy_reason, ''))) between 1 and 2000)
);

create index cash_book_reconciliations_history
  on public.cash_book_reconciliations(company_id, register_id, count_date desc, counted_at desc, id desc);

create table public.cash_book_reconciliation_adjustments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  register_id uuid not null,
  reconciliation_id uuid not null,
  ledger_entry_id uuid not null,
  adjustment_date date not null,
  entry_kind text not null check (entry_kind in ('income', 'expense')),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  description text not null check (length(btrim(description)) between 1 and 2000),
  reason text not null check (length(btrim(reason)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 180),
  constraint cash_book_reconciliation_adjustments_scope_key unique (company_id, register_id, id),
  constraint cash_book_reconciliation_adjustments_register_fkey
    foreign key (company_id, register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_reconciliation_adjustments_reconciliation_fkey
    foreign key (company_id, register_id, reconciliation_id)
    references public.cash_book_reconciliations(company_id, register_id, id) on delete restrict,
  constraint cash_book_reconciliation_adjustments_entry_fkey
    foreign key (company_id, register_id, ledger_entry_id)
    references public.cash_book_entries(company_id, register_id, id) on delete restrict,
  constraint cash_book_reconciliation_adjustments_one_per_count
    unique (company_id, register_id, reconciliation_id),
  constraint cash_book_reconciliation_adjustments_entry_key
    unique (company_id, register_id, ledger_entry_id),
  constraint cash_book_reconciliation_adjustments_idempotency_key
    unique (company_id, register_id, idempotency_key)
);

create index cash_book_reconciliation_adjustments_history
  on public.cash_book_reconciliation_adjustments(company_id, register_id, created_at desc, id desc);

create table public.cash_book_period_closures (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  register_id uuid not null,
  period_type text not null check (period_type in ('daily', 'monthly')),
  period_start date not null,
  period_end date not null,
  opening_balance_minor bigint not null check (opening_balance_minor between 0 and 9007199254740991),
  income_total_minor numeric not null,
  expense_total_minor numeric not null,
  closing_balance_minor bigint not null check (closing_balance_minor between 0 and 9007199254740991),
  reconciliation_id uuid,
  reconciliation_status text not null check (reconciliation_status in ('not_reconciled', 'matched', 'discrepancy')),
  closed_at timestamptz not null default clock_timestamp(),
  closed_by uuid not null,
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 180),
  constraint cash_book_period_closures_scope_key unique (company_id, register_id, id),
  constraint cash_book_period_closures_register_fkey
    foreign key (company_id, register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_period_closures_reconciliation_fkey
    foreign key (company_id, register_id, reconciliation_id)
    references public.cash_book_reconciliations(company_id, register_id, id) on delete restrict,
  constraint cash_book_period_closures_period_key
    unique (company_id, register_id, period_type, period_start),
  constraint cash_book_period_closures_idempotency_key
    unique (company_id, register_id, idempotency_key),
  constraint cash_book_period_closures_totals_are_minor_units
    check (income_total_minor = trunc(income_total_minor) and expense_total_minor = trunc(expense_total_minor)),
  constraint cash_book_period_closures_period_shape
    check ((period_type = 'daily' and period_start = period_end)
      or (period_type = 'monthly' and period_start = date_trunc('month', period_start)::date
        and period_end = (date_trunc('month', period_start) + interval '1 month' - interval '1 day')::date)),
  constraint cash_book_period_closures_reconciliation_shape
    check ((reconciliation_id is null and reconciliation_status = 'not_reconciled')
      or (reconciliation_id is not null and reconciliation_status in ('matched', 'discrepancy'))),
  constraint cash_book_period_closures_balance_equation
    check (closing_balance_minor::numeric = opening_balance_minor::numeric + income_total_minor - expense_total_minor)
);

create index cash_book_period_closures_history
  on public.cash_book_period_closures(company_id, register_id, period_start desc, closed_at desc, id desc);

alter table public.cash_book_reconciliations enable row level security;
alter table public.cash_book_reconciliation_adjustments enable row level security;
alter table public.cash_book_period_closures enable row level security;

create policy cash_book_reconciliations_owner_read
  on public.cash_book_reconciliations for select to authenticated
  using (public.cash_book_assert_access(company_id, false));
create policy cash_book_reconciliation_adjustments_owner_read
  on public.cash_book_reconciliation_adjustments for select to authenticated
  using (public.cash_book_assert_access(company_id, false));
create policy cash_book_period_closures_owner_read
  on public.cash_book_period_closures for select to authenticated
  using (public.cash_book_assert_access(company_id, false));

revoke all on table public.cash_book_reconciliations from public, anon, authenticated, service_role;
revoke all on table public.cash_book_reconciliation_adjustments from public, anon, authenticated, service_role;
revoke all on table public.cash_book_period_closures from public, anon, authenticated, service_role;
grant select on table public.cash_book_reconciliations to authenticated;
grant select on table public.cash_book_reconciliation_adjustments to authenticated;
grant select on table public.cash_book_period_closures to authenticated;

create function public.cash_book_guard_history_immutable()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Cash-book reconciliation and period-close history is immutable' using errcode = '55000';
end;
$function$;

create trigger cash_book_reconciliations_immutable
before update or delete on public.cash_book_reconciliations
for each row execute function public.cash_book_guard_history_immutable();
create trigger cash_book_reconciliation_adjustments_immutable
before update or delete on public.cash_book_reconciliation_adjustments
for each row execute function public.cash_book_guard_history_immutable();
create trigger cash_book_period_closures_immutable
before update or delete on public.cash_book_period_closures
for each row execute function public.cash_book_guard_history_immutable();

create function public.cash_book_reconcile_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_count_date date,
  p_counted_balance_minor bigint,
  p_notes text,
  p_discrepancy_reason text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  register_active boolean;
  opening_date date;
  prior public.cash_book_reconciliations%rowtype;
  expected_balance numeric;
  discrepancy numeric;
  inserted_id uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.active into register_active
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;

  if p_count_date is null or p_counted_balance_minor is null
    or p_counted_balance_minor not between 0 and 9007199254740991
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180
    or (p_notes is not null and length(btrim(p_notes)) > 2000)
    or (p_discrepancy_reason is not null and length(btrim(p_discrepancy_reason)) > 2000) then
    raise exception 'Invalid cash reconciliation details' using errcode = '22023';
  end if;
  if p_count_date > (clock_timestamp() at time zone 'Europe/Berlin')::date then
    raise exception 'Cash count date cannot be in the future' using errcode = '23514';
  end if;

  select r.opening_date into opening_date
  from public.cash_book_get_register_balances_v1(p_company_id) r
  where r.register_id = p_register_id;
  if opening_date is null or p_count_date < opening_date then
    raise exception 'Cash count date must be on or after the register opening' using errcode = '23514';
  end if;

  select r.* into prior from public.cash_book_reconciliations r
  where r.company_id = p_company_id and r.register_id = p_register_id
    and r.idempotency_key = btrim(p_idempotency_key);
  if found then
    if prior.count_date = p_count_date
      and prior.counted_balance_minor = p_counted_balance_minor
      and prior.notes is not distinct from nullif(btrim(p_notes), '')
      and prior.discrepancy_reason is not distinct from nullif(btrim(p_discrepancy_reason), '')
      and prior.created_by = actor_id then
      return prior.id;
    end if;
    raise exception 'Idempotency key was already used for a different cash count' using errcode = '23505';
  end if;

  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  select coalesce(sum(
    case
      when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
      when e.entry_kind = 'expense' then -e.amount_minor::numeric
      when original.entry_kind = 'expense' then e.amount_minor::numeric
      else -e.amount_minor::numeric
    end
  ), 0) into expected_balance
  from public.cash_book_entries e
  left join public.cash_book_entries original
    on original.company_id = e.company_id and original.register_id = e.register_id
    and original.id = e.reverses_entry_id
  where e.company_id = p_company_id and e.register_id = p_register_id and e.entry_date <= p_count_date;
  if expected_balance < 0 or expected_balance > 9007199254740991::numeric then
    raise exception 'Expected cash balance is outside the supported exact range' using errcode = '23514';
  end if;
  discrepancy := p_counted_balance_minor::numeric - expected_balance;
  if discrepancy <> 0 and length(btrim(coalesce(p_discrepancy_reason, ''))) = 0 then
    raise exception 'A discrepancy reason is required when counted cash differs from the ledger' using errcode = '22023';
  end if;

  insert into public.cash_book_reconciliations (
    company_id, register_id, count_date, expected_balance_minor, counted_balance_minor,
    discrepancy_minor, notes, discrepancy_reason, created_by, idempotency_key
  ) values (
    p_company_id, p_register_id, p_count_date, expected_balance::bigint, p_counted_balance_minor,
    discrepancy::bigint, nullif(btrim(p_notes), ''), nullif(btrim(p_discrepancy_reason), ''),
    actor_id, btrim(p_idempotency_key)
  ) returning id into inserted_id;
  return inserted_id;
end;
$function$;

create function public.cash_book_adjust_reconciliation_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_reconciliation_id uuid,
  p_adjustment_date date,
  p_description text,
  p_reason text,
  p_idempotency_key text
)
returns table (adjustment_id uuid, ledger_entry_id uuid, entry_kind text, amount_minor bigint)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  register_active boolean;
  opening_date date;
  closed_through date;
  reconciliation public.cash_book_reconciliations%rowtype;
  prior public.cash_book_reconciliation_adjustments%rowtype;
  adjustment_kind text;
  adjustment_amount bigint;
  ledger_id uuid;
  new_adjustment_id uuid;
  ledger_key text;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.active, r.closed_through_date into register_active, closed_through
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;
  if not register_active then raise exception 'Cash register is inactive' using errcode = '55000'; end if;

  select r.* into reconciliation
  from public.cash_book_reconciliations r
  where r.company_id = p_company_id and r.register_id = p_register_id and r.id = p_reconciliation_id
  for update;
  if not found then raise exception 'Cash reconciliation not found' using errcode = 'P0002'; end if;
  if reconciliation.discrepancy_minor = 0 then
    raise exception 'A balanced cash count does not need an adjustment' using errcode = '22023';
  end if;
  if p_adjustment_date is null or p_adjustment_date < reconciliation.count_date
    or p_adjustment_date > (clock_timestamp() at time zone 'Europe/Berlin')::date
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180
    or p_description is null or length(btrim(p_description)) not between 1 and 2000
    or p_reason is null or length(btrim(p_reason)) not between 1 and 2000 then
    raise exception 'Invalid reconciliation adjustment details or date' using errcode = '23514';
  end if;

  select r.opening_date into opening_date
  from public.cash_book_get_register_balances_v1(p_company_id) r
  where r.register_id = p_register_id;
  if opening_date is null or p_adjustment_date < opening_date then
    raise exception 'Adjustment date must be on or after the register opening' using errcode = '23514';
  end if;

  select a.* into prior from public.cash_book_reconciliation_adjustments a
  where a.company_id = p_company_id and a.register_id = p_register_id
    and a.reconciliation_id = p_reconciliation_id;
  if not found then
    select a.* into prior from public.cash_book_reconciliation_adjustments a
    where a.company_id = p_company_id and a.register_id = p_register_id
      and a.idempotency_key = btrim(p_idempotency_key);
  end if;
  if found then
    if prior.reconciliation_id = p_reconciliation_id and prior.adjustment_date = p_adjustment_date
      and prior.description = btrim(p_description) and prior.reason = btrim(p_reason)
      and prior.created_by = actor_id and prior.idempotency_key = btrim(p_idempotency_key) then
      return query select prior.id, prior.ledger_entry_id, prior.entry_kind, prior.amount_minor;
      return;
    end if;
    raise exception 'This cash count already has a different adjustment' using errcode = '23505';
  end if;
  if not register_active then raise exception 'Cash register is inactive' using errcode = '55000'; end if;
  if closed_through is not null and p_adjustment_date <= closed_through then
    raise exception 'Adjustment date is in a closed period' using errcode = '55000';
  end if;

  adjustment_kind := case when reconciliation.discrepancy_minor > 0 then 'income' else 'expense' end;
  adjustment_amount := abs(reconciliation.discrepancy_minor);
  ledger_key := btrim(p_idempotency_key) || ':ledger';
  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor, description,
    created_by, idempotency_key, opening_confirmed
  ) values (
    p_company_id, p_register_id, adjustment_kind, p_adjustment_date, adjustment_amount,
    btrim(p_description), actor_id, ledger_key, false
  ) returning id into ledger_id;
  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);

  insert into public.cash_book_reconciliation_adjustments (
    company_id, register_id, reconciliation_id, ledger_entry_id, adjustment_date,
    entry_kind, amount_minor, description, reason, created_by, idempotency_key
  ) values (
    p_company_id, p_register_id, p_reconciliation_id, ledger_id, p_adjustment_date,
    adjustment_kind, adjustment_amount, btrim(p_description), btrim(p_reason), actor_id, btrim(p_idempotency_key)
  ) returning id into new_adjustment_id;
  return query select new_adjustment_id, ledger_id, adjustment_kind, adjustment_amount;
end;
$function$;

create function public.cash_book_close_period_v2(
  p_company_id uuid,
  p_register_id uuid,
  p_period_type text,
  p_period_start date,
  p_period_end date,
  p_reconciliation_id uuid,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  register_active boolean;
  current_closed date;
  opening_date date;
  prior public.cash_book_period_closures%rowtype;
  reconciliation public.cash_book_reconciliations%rowtype;
  opening_balance numeric;
  income_total numeric;
  expense_total numeric;
  closing_balance numeric;
  reconciliation_status text := 'not_reconciled';
  inserted_id uuid;
  today_in_berlin date := (clock_timestamp() at time zone 'Europe/Berlin')::date;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.active, r.closed_through_date into register_active, current_closed
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;
  if not register_active then raise exception 'Cash register is inactive' using errcode = '55000'; end if;

  if p_period_type is null or p_period_type not in ('daily', 'monthly')
    or p_period_start is null or p_period_end is null
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180 then
    raise exception 'Invalid period closure details' using errcode = '22023';
  end if;
  if p_period_end > today_in_berlin then
    raise exception 'A future cash-book period cannot be closed' using errcode = '23514';
  end if;
  if (p_period_type = 'daily' and p_period_start <> p_period_end)
    or (p_period_type = 'monthly' and (p_period_start <> date_trunc('month', p_period_start)::date
      or p_period_end <> (date_trunc('month', p_period_start) + interval '1 month' - interval '1 day')::date)) then
    raise exception 'Period dates do not match the selected closing type' using errcode = '22023';
  end if;

  select r.opening_date into opening_date
  from public.cash_book_get_register_balances_v1(p_company_id) r
  where r.register_id = p_register_id;
  if opening_date is null or p_period_end < opening_date
    or (p_period_type = 'daily' and p_period_start < opening_date) then
    raise exception 'Closing period must include or follow the confirmed register opening' using errcode = '23514';
  end if;

  select c.* into prior from public.cash_book_period_closures c
  where c.company_id = p_company_id and c.register_id = p_register_id
    and c.period_type = p_period_type and c.period_start = p_period_start;
  if found then
    if prior.period_end = p_period_end and prior.reconciliation_id is not distinct from p_reconciliation_id
      and prior.idempotency_key = btrim(p_idempotency_key) and prior.closed_by = actor_id then
      return prior.id;
    end if;
    raise exception 'This cash-book period already has a different immutable closing record' using errcode = '23505';
  end if;

  if p_reconciliation_id is not null then
    select r.* into reconciliation from public.cash_book_reconciliations r
    where r.company_id = p_company_id and r.register_id = p_register_id
      and r.id = p_reconciliation_id and r.count_date = p_period_end;
    if not found then
      raise exception 'The selected cash reconciliation must belong to this register and period end date' using errcode = '23514';
    end if;
    reconciliation_status := case when reconciliation.discrepancy_minor = 0 then 'matched' else 'discrepancy' end;
  end if;

  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  select case when p_period_start <= opening_date
        then coalesce(sum(e.amount_minor::numeric) filter (where e.entry_kind = 'opening'), 0)
        else coalesce(sum(case
      when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
      when e.entry_kind = 'expense' then -e.amount_minor::numeric
      when original.entry_kind = 'expense' then e.amount_minor::numeric
      else -e.amount_minor::numeric
    end) filter (where e.entry_date < p_period_start), 0)
      end,
    coalesce(sum(case
      when e.entry_kind = 'income' then e.amount_minor::numeric
      when e.entry_kind = 'reversal' and original.entry_kind = 'income' then -e.amount_minor::numeric
      else 0::numeric
    end) filter (where e.entry_date between p_period_start and p_period_end), 0),
    coalesce(sum(case
      when e.entry_kind = 'expense' then e.amount_minor::numeric
      when e.entry_kind = 'reversal' and original.entry_kind = 'expense' then -e.amount_minor::numeric
      else 0::numeric
    end) filter (where e.entry_date between p_period_start and p_period_end), 0),
    coalesce(sum(case
      when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
      when e.entry_kind = 'expense' then -e.amount_minor::numeric
      when original.entry_kind = 'expense' then e.amount_minor::numeric
      else -e.amount_minor::numeric
    end) filter (where e.entry_date <= p_period_end), 0)
  into opening_balance, income_total, expense_total, closing_balance
  from public.cash_book_entries e
  left join public.cash_book_entries original
    on original.company_id = e.company_id and original.register_id = e.register_id
    and original.id = e.reverses_entry_id
  where e.company_id = p_company_id and e.register_id = p_register_id;

  if opening_balance not between 0 and 9007199254740991::numeric
    or closing_balance not between 0 and 9007199254740991::numeric
    or closing_balance <> opening_balance + income_total - expense_total then
    raise exception 'Period totals are outside the exact supported balance range' using errcode = '23514';
  end if;

  insert into public.cash_book_period_closures (
    company_id, register_id, period_type, period_start, period_end,
    opening_balance_minor, income_total_minor, expense_total_minor, closing_balance_minor,
    reconciliation_id, reconciliation_status, closed_by, idempotency_key
  ) values (
    p_company_id, p_register_id, p_period_type, p_period_start, p_period_end,
    opening_balance::bigint, income_total, expense_total, closing_balance::bigint,
    p_reconciliation_id, reconciliation_status, actor_id, btrim(p_idempotency_key)
  ) returning id into inserted_id;

  update public.cash_book_registers
  set closed_through_date = greatest(coalesce(current_closed, p_period_end), p_period_end),
      period_closed_at = clock_timestamp(), period_closed_by = actor_id, period_close_key = btrim(p_idempotency_key)
  where company_id = p_company_id and id = p_register_id;
  return inserted_id;
end;
$function$;

revoke all on function public.cash_book_close_period_v1(uuid, uuid, date, text) from public, anon, authenticated;
revoke all on function public.cash_book_guard_history_immutable() from public, anon, authenticated;
revoke all on function public.cash_book_reconcile_v1(uuid, uuid, date, bigint, text, text, text) from public, anon, authenticated;
revoke all on function public.cash_book_adjust_reconciliation_v1(uuid, uuid, uuid, date, text, text, text) from public, anon, authenticated;
revoke all on function public.cash_book_close_period_v2(uuid, uuid, text, date, date, uuid, text) from public, anon, authenticated;
grant execute on function public.cash_book_reconcile_v1(uuid, uuid, date, bigint, text, text, text) to authenticated;
grant execute on function public.cash_book_adjust_reconciliation_v1(uuid, uuid, uuid, date, text, text, text) to authenticated;
grant execute on function public.cash_book_close_period_v2(uuid, uuid, text, date, date, uuid, text) to authenticated;

comment on table public.cash_book_reconciliations is 'Immutable physical cash counts; discrepancies never adjust the ledger.';
comment on table public.cash_book_reconciliation_adjustments is 'Immutable authorized ledger adjustments explicitly linked to a prior physical cash count.';
comment on table public.cash_book_period_closures is 'Immutable daily/monthly closing snapshots with optional cash-count status.';
comment on function public.cash_book_reconcile_v1(uuid, uuid, date, bigint, text, text, text) is 'Records an authorized physical count against the locked, exact ledger balance without changing postings.';
comment on function public.cash_book_adjust_reconciliation_v1(uuid, uuid, uuid, date, text, text, text) is 'Posts one explicitly authorized income/expense adjustment for a count discrepancy; it never runs during reconciliation itself.';
comment on function public.cash_book_close_period_v2(uuid, uuid, text, date, date, uuid, text) is 'Creates an immutable daily or monthly closing snapshot and atomically advances the register posting boundary.';
