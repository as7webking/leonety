-- PREPARED: atomic same-workspace cash transfers between Kassenbuch registers.
-- Apply only to an isolated database first. Do not execute against production
-- without a separate schema review and explicit deployment approval.

begin;

do $preflight$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.cash_book_registers') is null
    or to_regclass('public.cash_book_entries') is null
    or to_regclass('public.cash_book_period_closures') is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is null
    or to_regprocedure('public.cash_book_transfer_between_registers_v1(uuid,uuid,uuid,date,bigint,text,text,text,uuid,text)') is not null
    or to_regclass('public.cash_book_transfers') is not null
    or exists (select 1 from information_schema.columns where table_schema='public' and table_name='cash_book_entries' and column_name='transfer_id') then
    raise exception 'Cash transfer prerequisites or objects differ; inspect schema drift before applying';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.cash_book_entries'::regclass and contype='u'
      and pg_catalog.pg_get_constraintdef(oid, true) = 'UNIQUE (company_id, register_id, id)'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.cash_book_registers'::regclass and contype='u'
      and pg_catalog.pg_get_constraintdef(oid, true) = 'UNIQUE (company_id, id)'
  ) then
    raise exception 'Cash-book composite identities differ from the expected repository schema';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.cash_book_period_closures'::regclass and conname='cash_book_period_closures_totals_are_minor_units')
    or not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.cash_book_period_closures'::regclass and conname='cash_book_period_closures_balance_equation')
    or exists (select 1 from information_schema.columns where table_schema='public' and table_name='cash_book_period_closures' and column_name in ('transfer_in_total_minor','transfer_out_total_minor')) then
    raise exception 'Cash-book period closure schema differs from the expected pre-transfer version';
  end if;
end;
$preflight$;

alter table public.cash_book_period_closures
  add column transfer_in_total_minor numeric not null default 0,
  add column transfer_out_total_minor numeric not null default 0;
alter table public.cash_book_period_closures
  drop constraint cash_book_period_closures_totals_are_minor_units,
  drop constraint cash_book_period_closures_balance_equation;
alter table public.cash_book_period_closures
  add constraint cash_book_period_closures_totals_are_minor_units check (
    income_total_minor = trunc(income_total_minor)
    and expense_total_minor = trunc(expense_total_minor)
    and transfer_in_total_minor = trunc(transfer_in_total_minor)
    and transfer_out_total_minor = trunc(transfer_out_total_minor)
  ),
  add constraint cash_book_period_closures_balance_equation check (
    closing_balance_minor::numeric = opening_balance_minor::numeric + income_total_minor - expense_total_minor
      + transfer_in_total_minor - transfer_out_total_minor
  );

create table public.cash_book_transfers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  source_register_id uuid not null,
  destination_register_id uuid not null,
  transfer_date date not null,
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 9007199254740991),
  description text not null check (length(btrim(description)) between 1 and 2000),
  receipt_reference text not null check (length(btrim(receipt_reference)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 180),
  outgoing_entry_id uuid not null,
  incoming_entry_id uuid not null,
  reversal_of_transfer_id uuid,
  correction_reason text,
  constraint cash_book_transfers_identity unique (company_id, id),
  constraint cash_book_transfers_idempotency unique (company_id, idempotency_key),
  constraint cash_book_transfers_source_register_fkey foreign key (company_id, source_register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_transfers_destination_register_fkey foreign key (company_id, destination_register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_transfers_distinct_registers check (source_register_id <> destination_register_id),
  constraint cash_book_transfers_outgoing_entry_fkey foreign key (company_id, source_register_id, outgoing_entry_id)
    references public.cash_book_entries(company_id, register_id, id) on delete restrict deferrable initially deferred,
  constraint cash_book_transfers_incoming_entry_fkey foreign key (company_id, destination_register_id, incoming_entry_id)
    references public.cash_book_entries(company_id, register_id, id) on delete restrict deferrable initially deferred,
  constraint cash_book_transfers_reversal_fkey foreign key (company_id, reversal_of_transfer_id)
    references public.cash_book_transfers(company_id, id) on delete restrict,
  constraint cash_book_transfers_reversal_shape check (
    (reversal_of_transfer_id is null and correction_reason is null)
    or (reversal_of_transfer_id is not null and length(btrim(coalesce(correction_reason, ''))) between 1 and 2000)
  ),
  constraint cash_book_transfers_distinct_entries check (outgoing_entry_id <> incoming_entry_id)
);

create unique index cash_book_transfers_one_reversal_per_transfer
  on public.cash_book_transfers(company_id, reversal_of_transfer_id)
  where reversal_of_transfer_id is not null;
create index cash_book_transfers_workspace_history
  on public.cash_book_transfers(company_id, transfer_date desc, created_at desc, id desc);
create index cash_book_transfers_source_history
  on public.cash_book_transfers(company_id, source_register_id, transfer_date, id);
create index cash_book_transfers_destination_history
  on public.cash_book_transfers(company_id, destination_register_id, transfer_date, id);

alter table public.cash_book_entries add column transfer_id uuid;
alter table public.cash_book_entries
  add constraint cash_book_entries_transfer_fkey foreign key (company_id, transfer_id)
    references public.cash_book_transfers(company_id, id) on delete restrict;
alter table public.cash_book_entries
  add constraint cash_book_entries_transfer_shape check (transfer_id is null or entry_kind in ('income', 'expense'));
create index cash_book_entries_transfer_idx
  on public.cash_book_entries(company_id, transfer_id) where transfer_id is not null;

create function public.cash_book_guard_transfer_append_only()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Cash transfer history is append-only' using errcode = '55000';
end;
$function$;

create trigger cash_book_transfers_append_only
before update or delete on public.cash_book_transfers
for each row execute function public.cash_book_guard_transfer_append_only();

alter table public.cash_book_transfers enable row level security;
revoke all on table public.cash_book_transfers from public, anon, authenticated, service_role;
grant select on table public.cash_book_transfers to authenticated;
grant select, insert, update, delete on table public.cash_book_transfers to service_role;
create policy cash_book_transfers_owner_read
  on public.cash_book_transfers for select to authenticated
  using (public.cash_book_can_read_v1(company_id));

revoke all on function public.cash_book_guard_transfer_append_only() from public, anon, authenticated;

create function public.cash_book_transfer_between_registers_v1(
  p_company_id uuid,
  p_source_register_id uuid,
  p_destination_register_id uuid,
  p_transfer_date date,
  p_amount_minor bigint,
  p_description text,
  p_receipt_reference text,
  p_idempotency_key text,
  p_reversal_of_transfer_id uuid default null,
  p_correction_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  source_register public.cash_book_registers%rowtype;
  destination_register public.cash_book_registers%rowtype;
  source_opening_date date;
  destination_opening_date date;
  prior public.cash_book_transfers%rowtype;
  original public.cash_book_transfers%rowtype;
  transfer_id uuid := gen_random_uuid();
  outgoing_id uuid := gen_random_uuid();
  incoming_id uuid := gen_random_uuid();
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if p_source_register_id is null or p_destination_register_id is null
    or p_source_register_id = p_destination_register_id
    or p_transfer_date is null or p_amount_minor is null or p_amount_minor <= 0
    or p_amount_minor > 9007199254740991
    or p_description is null or length(btrim(p_description)) not between 1 and 2000
    or p_receipt_reference is null or length(btrim(p_receipt_reference)) not between 1 and 500
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180
    or (p_reversal_of_transfer_id is null and p_correction_reason is not null)
    or (p_reversal_of_transfer_id is not null and length(btrim(coalesce(p_correction_reason, ''))) not between 1 and 2000) then
    raise exception 'Invalid cash transfer details' using errcode = '22023';
  end if;

  -- Stable lock ordering serializes transfers with postings/closures and avoids
  -- opposite-direction transfer deadlocks.
  perform r.id from public.cash_book_registers r
  where r.company_id = p_company_id and r.id in (p_source_register_id, p_destination_register_id)
  order by r.id for update;
  select r.* into source_register from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_source_register_id;
  select r.* into destination_register from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_destination_register_id;
  if source_register.id is null or destination_register.id is null then
    raise exception 'Cash register not found in this workspace' using errcode = 'P0002';
  end if;
  if not source_register.active or not destination_register.active then
    raise exception 'Cash transfers require active registers' using errcode = '55000';
  end if;
  if source_register.currency <> destination_register.currency then
    raise exception 'Cash transfer currencies must match; conversion is not supported' using errcode = '22023';
  end if;
  select min(e.entry_date) into source_opening_date from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_source_register_id and e.entry_kind = 'opening';
  select min(e.entry_date) into destination_opening_date from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_destination_register_id and e.entry_kind = 'opening';

  select t.* into prior from public.cash_book_transfers t
  where t.company_id = p_company_id and t.idempotency_key = btrim(p_idempotency_key);
  if found then
    if prior.source_register_id = p_source_register_id
      and prior.destination_register_id = p_destination_register_id
      and prior.transfer_date = p_transfer_date and prior.amount_minor = p_amount_minor
      and prior.description = btrim(p_description)
      and prior.receipt_reference = btrim(p_receipt_reference)
      and prior.reversal_of_transfer_id is not distinct from p_reversal_of_transfer_id
      and prior.correction_reason is not distinct from nullif(btrim(p_correction_reason), '')
      and prior.created_by = actor_id then return prior.id; end if;
    raise exception 'Idempotency key was already used for a different transfer' using errcode = '23505';
  end if;

  if p_reversal_of_transfer_id is not null then
    select t.* into original from public.cash_book_transfers t
    where t.company_id = p_company_id and t.id = p_reversal_of_transfer_id for update;
    if not found then raise exception 'Original transfer not found' using errcode = 'P0002'; end if;
    if original.reversal_of_transfer_id is not null
      or original.source_register_id <> p_destination_register_id
      or original.destination_register_id <> p_source_register_id
      or original.amount_minor <> p_amount_minor
      or p_transfer_date < original.transfer_date
      or exists (select 1 from public.cash_book_transfers t where t.company_id = p_company_id and t.reversal_of_transfer_id = original.id) then
      raise exception 'Transfer cannot be reversed with these details' using errcode = '23505';
    end if;
  end if;

  if (source_register.closed_through_date is not null and p_transfer_date <= source_register.closed_through_date)
    or (destination_register.closed_through_date is not null and p_transfer_date <= destination_register.closed_through_date)
    or (source_opening_date is not null and p_transfer_date < source_opening_date)
    or (destination_opening_date is not null and p_transfer_date < destination_opening_date) then
    raise exception 'Transfer date is outside an open register period' using errcode = '55000';
  end if;
  if not exists (select 1 from public.cash_book_entries e where e.company_id = p_company_id
      and e.register_id = p_source_register_id and e.entry_kind = 'opening')
    or not exists (select 1 from public.cash_book_entries e where e.company_id = p_company_id
      and e.register_id = p_destination_register_id and e.entry_kind = 'opening') then
    raise exception 'Both registers require a confirmed opening balance before transfer' using errcode = '23514';
  end if;

  insert into public.cash_book_transfers (
    id, company_id, source_register_id, destination_register_id, transfer_date,
    amount_minor, description, receipt_reference, created_by, idempotency_key,
    outgoing_entry_id, incoming_entry_id, reversal_of_transfer_id, correction_reason
  ) values (
    transfer_id, p_company_id, p_source_register_id, p_destination_register_id, p_transfer_date,
    p_amount_minor, btrim(p_description), btrim(p_receipt_reference), actor_id, btrim(p_idempotency_key),
    outgoing_id, incoming_id, p_reversal_of_transfer_id, nullif(btrim(p_correction_reason), '')
  );

  insert into public.cash_book_entries (
    id, company_id, register_id, entry_kind, entry_date, amount_minor, description,
    receipt_reference, created_by, idempotency_key, opening_confirmed, transfer_id
  ) values (
    outgoing_id, p_company_id, p_source_register_id, 'expense', p_transfer_date, p_amount_minor,
    left('Transfer ' || transfer_id::text || ': ' || btrim(p_description), 2000),
    btrim(p_receipt_reference), actor_id, left(btrim(p_idempotency_key) || ':out', 200), false, transfer_id
  );
  insert into public.cash_book_entries (
    id, company_id, register_id, entry_kind, entry_date, amount_minor, description,
    receipt_reference, created_by, idempotency_key, opening_confirmed, transfer_id
  ) values (
    incoming_id, p_company_id, p_destination_register_id, 'income', p_transfer_date, p_amount_minor,
    left('Transfer ' || transfer_id::text || ': ' || btrim(p_description), 2000),
    btrim(p_receipt_reference), actor_id, left(btrim(p_idempotency_key) || ':in', 200), false, transfer_id
  );

  perform public.cash_book_assert_nonnegative(p_company_id, p_source_register_id);
  perform public.cash_book_assert_nonnegative(p_company_id, p_destination_register_id);
  return transfer_id;
end;
$function$;

create or replace function public.cash_book_close_period_v2(
  p_company_id uuid, p_register_id uuid, p_period_type text,
  p_period_start date, p_period_end date, p_reconciliation_id uuid, p_idempotency_key text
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
  transfer_in_total numeric;
  transfer_out_total numeric;
  closing_balance numeric;
  reconciliation_status text := 'not_reconciled';
  inserted_id uuid;
  today_in_berlin date := (clock_timestamp() at time zone 'Europe/Berlin')::date;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  select r.active, r.closed_through_date into register_active, current_closed
  from public.cash_book_registers r where r.company_id = p_company_id and r.id = p_register_id for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;
  if not register_active then raise exception 'Cash register is inactive' using errcode = '55000'; end if;
  if p_period_type not in ('daily', 'monthly') or p_period_start is null or p_period_end is null
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180 then
    raise exception 'Invalid period closure details' using errcode = '22023';
  end if;
  if p_period_end > today_in_berlin then raise exception 'A future cash-book period cannot be closed' using errcode = '23514'; end if;
  if (p_period_type = 'daily' and p_period_start <> p_period_end)
    or (p_period_type = 'monthly' and (p_period_start <> date_trunc('month', p_period_start)::date
      or p_period_end <> (date_trunc('month', p_period_start) + interval '1 month' - interval '1 day')::date)) then
    raise exception 'Period dates do not match the selected closing type' using errcode = '22023';
  end if;
  select r.opening_date into opening_date from public.cash_book_get_register_balances_v1(p_company_id) r where r.register_id = p_register_id;
  if opening_date is null or p_period_end < opening_date or (p_period_type = 'daily' and p_period_start < opening_date) then
    raise exception 'Closing period must include or follow the confirmed register opening' using errcode = '23514';
  end if;
  select c.* into prior from public.cash_book_period_closures c
  where c.company_id = p_company_id and c.register_id = p_register_id and c.period_type = p_period_type and c.period_start = p_period_start;
  if found then
    if prior.period_end = p_period_end and prior.reconciliation_id is not distinct from p_reconciliation_id
      and prior.idempotency_key = btrim(p_idempotency_key) and prior.closed_by = actor_id then return prior.id; end if;
    raise exception 'This cash-book period already has a different immutable closing record' using errcode = '23505';
  end if;
  if p_reconciliation_id is not null then
    select r.* into reconciliation from public.cash_book_reconciliations r
    where r.company_id = p_company_id and r.register_id = p_register_id and r.id = p_reconciliation_id and r.count_date = p_period_end;
    if not found then raise exception 'The selected cash reconciliation must belong to this register and period end date' using errcode = '23514'; end if;
    reconciliation_status := case when reconciliation.discrepancy_minor = 0 then 'matched' else 'discrepancy' end;
  end if;
  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  select case when p_period_start <= opening_date
        then coalesce(sum(e.amount_minor::numeric) filter (where e.entry_kind = 'opening'), 0)
        else coalesce(sum(case when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
          when e.entry_kind = 'expense' then -e.amount_minor::numeric
          when original.entry_kind = 'expense' then e.amount_minor::numeric else -e.amount_minor::numeric end)
          filter (where e.entry_date < p_period_start), 0) end,
    coalesce(sum(case when e.transfer_id is null and e.entry_kind = 'income' then e.amount_minor::numeric
      when e.transfer_id is null and e.entry_kind = 'reversal' and original.transfer_id is null and original.entry_kind = 'income' then -e.amount_minor::numeric
      else 0::numeric end) filter (where e.entry_date between p_period_start and p_period_end), 0),
    coalesce(sum(case when e.transfer_id is null and e.entry_kind = 'expense' then e.amount_minor::numeric
      when e.transfer_id is null and e.entry_kind = 'reversal' and original.transfer_id is null and original.entry_kind = 'expense' then -e.amount_minor::numeric
      else 0::numeric end) filter (where e.entry_date between p_period_start and p_period_end), 0),
    coalesce(sum(case when e.transfer_id is not null and e.entry_kind = 'income' then e.amount_minor::numeric else 0::numeric end)
      filter (where e.entry_date between p_period_start and p_period_end), 0),
    coalesce(sum(case when e.transfer_id is not null and e.entry_kind = 'expense' then e.amount_minor::numeric else 0::numeric end)
      filter (where e.entry_date between p_period_start and p_period_end), 0),
    coalesce(sum(case when e.entry_kind in ('opening', 'income') then e.amount_minor::numeric
      when e.entry_kind = 'expense' then -e.amount_minor::numeric
      when original.entry_kind = 'expense' then e.amount_minor::numeric else -e.amount_minor::numeric end)
      filter (where e.entry_date <= p_period_end), 0)
  into opening_balance, income_total, expense_total, transfer_in_total, transfer_out_total, closing_balance
  from public.cash_book_entries e
  left join public.cash_book_entries original on original.company_id = e.company_id and original.register_id = e.register_id and original.id = e.reverses_entry_id
  where e.company_id = p_company_id and e.register_id = p_register_id;
  if opening_balance not between 0 and 9007199254740991::numeric
    or closing_balance not between 0 and 9007199254740991::numeric
    or closing_balance <> opening_balance + income_total - expense_total + transfer_in_total - transfer_out_total then
    raise exception 'Period totals are outside the exact supported balance range' using errcode = '23514';
  end if;
  insert into public.cash_book_period_closures (
    company_id, register_id, period_type, period_start, period_end, opening_balance_minor,
    income_total_minor, expense_total_minor, transfer_in_total_minor, transfer_out_total_minor,
    closing_balance_minor, reconciliation_id, reconciliation_status, closed_by, idempotency_key
  ) values (
    p_company_id, p_register_id, p_period_type, p_period_start, p_period_end, opening_balance::bigint,
    income_total, expense_total, transfer_in_total, transfer_out_total, closing_balance::bigint,
    p_reconciliation_id, reconciliation_status, actor_id, btrim(p_idempotency_key)
  ) returning id into inserted_id;
  update public.cash_book_registers set closed_through_date = greatest(coalesce(current_closed, p_period_end), p_period_end),
    period_closed_at = clock_timestamp(), period_closed_by = actor_id, period_close_key = btrim(p_idempotency_key)
  where company_id = p_company_id and id = p_register_id;
  return inserted_id;
end;
$function$;

revoke all on function public.cash_book_transfer_between_registers_v1(uuid,uuid,uuid,date,bigint,text,text,text,uuid,text)
  from public, anon, authenticated;
grant execute on function public.cash_book_transfer_between_registers_v1(uuid,uuid,uuid,date,bigint,text,text,text,uuid,text)
  to authenticated;

comment on table public.cash_book_transfers is
  'Append-only atomic same-currency transfers between cash registers in one workspace; never a business income or expense.';
comment on function public.cash_book_transfer_between_registers_v1(uuid,uuid,uuid,date,bigint,text,text,text,uuid,text) is
  'Atomically appends linked outgoing/incoming entries under deterministic register locks; optional linked reversal uses the same atomic path.';

comment on function public.cash_book_close_period_v2(uuid,uuid,text,date,date,uuid,text) is
  'Immutable closing snapshots report internal cash transfers separately from business cash income and expenses.';

commit;
