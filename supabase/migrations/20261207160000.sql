-- PREPARED: immutable EUR denomination snapshots for physical cash counts.
-- Apply only after reviewing the deployed cash-book reconciliation schema.

do $preflight$
begin
  if to_regclass('public.cash_book_reconciliations') is null then
    raise exception 'cash_book_reconciliations is missing; apply its approved migration first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'cash_book_reconciliations'
      and column_name = 'denomination_snapshot'
  ) then
    raise exception 'cash_book_reconciliations.denomination_snapshot already exists; inspect schema drift';
  end if;
  if to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is null
    or to_regprocedure('public.cash_book_get_register_balances_v1(uuid)') is null
    or to_regprocedure('public.cash_book_reconcile_v1(uuid,uuid,date,bigint,text,text,text)') is null then
    raise exception 'Cash-book reconciliation dependencies are missing; inspect migration state';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger tr
    join pg_catalog.pg_class tbl on tbl.oid = tr.tgrelid
    join pg_catalog.pg_namespace ns on ns.oid = tbl.relnamespace
    where ns.nspname = 'public' and tbl.relname = 'cash_book_reconciliations'
      and tr.tgname = 'cash_book_reconciliations_immutable' and not tr.tgisinternal
  ) then
    raise exception 'Cash-book reconciliation immutability trigger is missing';
  end if;
  if to_regprocedure('public.cash_book_reconcile_denominations_v1(uuid,uuid,date,bigint,jsonb,text,text,text)') is not null then
    raise exception 'cash_book_reconcile_denominations_v1 already exists; inspect schema drift';
  end if;
end;
$preflight$;

alter table public.cash_book_reconciliations
  add column denomination_snapshot jsonb;

alter table public.cash_book_reconciliations
  add constraint cash_book_reconciliations_denomination_snapshot_shape
  check (denomination_snapshot is null or case
    when jsonb_typeof(denomination_snapshot) = 'object'
      and denomination_snapshot - array['currency', 'denominations'] = '{}'::jsonb
      and denomination_snapshot ->> 'currency' = 'EUR'
      and jsonb_typeof(denomination_snapshot -> 'denominations') = 'array'
    then jsonb_array_length(denomination_snapshot -> 'denominations') = 15
    else false
  end);

create function public.cash_book_reconcile_denominations_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_count_date date,
  p_counted_balance_minor bigint,
  p_denomination_snapshot jsonb,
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
  opening_date date;
  prior public.cash_book_reconciliations%rowtype;
  expected_balance numeric;
  discrepancy numeric;
  counted_total numeric := 0;
  denomination_value numeric;
  quantity_value numeric;
  subtotal_value numeric;
  seen_values bigint[] := array[]::bigint[];
  allowed_values constant bigint[] := array[50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];
  item jsonb;
  canonical_lines jsonb := '[]'::jsonb;
  canonical_snapshot jsonb;
  inserted_id uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  perform 1 from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;

  if actor_id is null or p_count_date is null or p_counted_balance_minor is null
    or p_counted_balance_minor not between 0 and 9007199254740991
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180
    or (p_notes is not null and length(btrim(p_notes)) > 2000)
    or (p_discrepancy_reason is not null and length(btrim(p_discrepancy_reason)) > 2000)
    or p_denomination_snapshot is null
    or jsonb_typeof(p_denomination_snapshot) is distinct from 'object'
    or not (p_denomination_snapshot ?& array['currency', 'denominations'])
    or p_denomination_snapshot - array['currency', 'denominations'] <> '{}'::jsonb
    or p_denomination_snapshot ->> 'currency' is distinct from 'EUR'
    or jsonb_typeof(p_denomination_snapshot -> 'denominations') is distinct from 'array' then
    raise exception 'Invalid denomination cash count' using errcode = '22023';
  end if;
  if jsonb_array_length(p_denomination_snapshot -> 'denominations') <> 15 then
    raise exception 'Invalid denomination cash count' using errcode = '22023';
  end if;
  if p_count_date > (clock_timestamp() at time zone 'Europe/Berlin')::date then
    raise exception 'Cash count date cannot be in the future' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.cash_book_registers r
    where r.company_id = p_company_id and r.id = p_register_id and upper(r.currency) = 'EUR'
  ) then
    raise exception 'Denomination counting is not configured for this register currency' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(p_denomination_snapshot -> 'denominations') loop
    if jsonb_typeof(item) is distinct from 'object'
      or not (item ?& array['denominationMinor', 'quantity', 'subtotalMinor'])
      or item - array['denominationMinor', 'quantity', 'subtotalMinor'] <> '{}'::jsonb
      or jsonb_typeof(item -> 'denominationMinor') is distinct from 'string'
      or jsonb_typeof(item -> 'quantity') is distinct from 'string'
      or jsonb_typeof(item -> 'subtotalMinor') is distinct from 'string'
      or coalesce(item ->> 'denominationMinor', '') !~ '^(0|[1-9][0-9]*)$'
      or coalesce(item ->> 'quantity', '') !~ '^(0|[1-9][0-9]*)$'
      or coalesce(item ->> 'subtotalMinor', '') !~ '^(0|[1-9][0-9]*)$' then
      raise exception 'Invalid denomination count line' using errcode = '22023';
    end if;

    denomination_value := (item ->> 'denominationMinor')::numeric;
    quantity_value := (item ->> 'quantity')::numeric;
    subtotal_value := (item ->> 'subtotalMinor')::numeric;
    if denomination_value not between 1 and 50000
      or denomination_value <> trunc(denomination_value)
      or not (denomination_value::bigint = any(allowed_values))
      or quantity_value > 9007199254740991
      or subtotal_value > 9007199254740991
      or subtotal_value <> denomination_value * quantity_value
      or denomination_value::bigint = any(seen_values) then
      raise exception 'Invalid denomination value, quantity or subtotal' using errcode = '22023';
    end if;

    seen_values := array_append(seen_values, denomination_value::bigint);
    counted_total := counted_total + subtotal_value;
    canonical_lines := canonical_lines || jsonb_build_array(jsonb_build_object(
      'denominationMinor', denomination_value::bigint::text,
      'quantity', quantity_value::bigint::text,
      'subtotalMinor', subtotal_value::bigint::text
    ));
  end loop;

  if cardinality(seen_values) <> cardinality(allowed_values)
    or not (seen_values @> allowed_values)
    or counted_total > 9007199254740991
    or counted_total <> p_counted_balance_minor::numeric then
    raise exception 'Denomination count does not equal the reported cash total' using errcode = '23514';
  end if;
  canonical_snapshot := jsonb_build_object('currency', 'EUR', 'denominations', canonical_lines);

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
      and prior.denomination_snapshot = canonical_snapshot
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
    discrepancy_minor, notes, discrepancy_reason, created_by, idempotency_key, denomination_snapshot
  ) values (
    p_company_id, p_register_id, p_count_date, expected_balance::bigint, p_counted_balance_minor,
    discrepancy::bigint, nullif(btrim(p_notes), ''), nullif(btrim(p_discrepancy_reason), ''),
    actor_id, btrim(p_idempotency_key), canonical_snapshot
  ) returning id into inserted_id;
  return inserted_id;
end;
$function$;

revoke all on function public.cash_book_reconcile_denominations_v1(uuid,uuid,date,bigint,jsonb,text,text,text) from public, anon, authenticated;
grant execute on function public.cash_book_reconcile_denominations_v1(uuid,uuid,date,bigint,jsonb,text,text,text) to authenticated;

comment on column public.cash_book_reconciliations.denomination_snapshot is
  'Immutable canonical physical cash denomination snapshot; null denotes a manually entered total.';
comment on function public.cash_book_reconcile_denominations_v1(uuid,uuid,date,bigint,jsonb,text,text,text) is
  'Records an EUR cash denomination count atomically with the locked exact ledger balance; never changes cash postings.';
