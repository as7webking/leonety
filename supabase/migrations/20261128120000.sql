-- PREPARED: guarded write API for the existing Kassenbuch DE tables.
-- This migration does not create or alter ledger tables. Compatible RPCs that
-- already exist are replaced with these reviewed definitions; incompatible
-- return types stop the migration before any function is changed.

do $preflight$
declare
  registers_table regclass := to_regclass('public.cash_book_registers');
  entries_table regclass := to_regclass('public.cash_book_entries');
begin
  if registers_table is null or entries_table is null then
    raise exception 'Kassenbuch tables are missing; inspect production schema before applying this migration';
  end if;

  if (select count(*) from pg_catalog.pg_attribute where attrelid = registers_table and attnum > 0 and not attisdropped) <> 7
    or (select count(*) from pg_catalog.pg_attribute where attrelid = entries_table and attnum > 0 and not attisdropped) <> 14
    or exists (
      select 1
      from (values
        ('cash_book_registers', 'id', 'uuid', 'NO'),
        ('cash_book_registers', 'company_id', 'uuid', 'NO'),
        ('cash_book_registers', 'name', 'text', 'NO'),
        ('cash_book_registers', 'currency', 'text', 'NO'),
        ('cash_book_registers', 'active', 'bool', 'NO'),
        ('cash_book_registers', 'created_at', 'timestamptz', 'NO'),
        ('cash_book_registers', 'created_by', 'uuid', 'NO'),
        ('cash_book_entries', 'id', 'uuid', 'NO'),
        ('cash_book_entries', 'company_id', 'uuid', 'NO'),
        ('cash_book_entries', 'register_id', 'uuid', 'NO'),
        ('cash_book_entries', 'entry_kind', 'text', 'NO'),
        ('cash_book_entries', 'entry_date', 'date', 'NO'),
        ('cash_book_entries', 'amount_minor', 'int8', 'NO'),
        ('cash_book_entries', 'description', 'text', 'NO'),
        ('cash_book_entries', 'receipt_reference', 'text', 'YES'),
        ('cash_book_entries', 'created_at', 'timestamptz', 'NO'),
        ('cash_book_entries', 'created_by', 'uuid', 'NO'),
        ('cash_book_entries', 'idempotency_key', 'text', 'NO'),
        ('cash_book_entries', 'opening_confirmed', 'bool', 'NO'),
        ('cash_book_entries', 'reverses_entry_id', 'uuid', 'YES'),
        ('cash_book_entries', 'correction_reason', 'text', 'YES')
      ) as expected(table_name, column_name, udt_name, is_nullable)
      where not exists (
        select 1 from information_schema.columns c
        where c.table_schema = 'public'
          and c.table_name = expected.table_name
          and c.column_name = expected.column_name
          and c.udt_name = expected.udt_name
          and c.is_nullable = expected.is_nullable
      )
    )
    or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_registers'
        and column_name = 'company_id' and udt_name = 'uuid' and is_nullable = 'NO'
    )
    or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_registers'
        and column_name = 'currency' and udt_name = 'text' and is_nullable = 'NO'
    )
    or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_entries'
        and column_name = 'company_id' and udt_name = 'uuid' and is_nullable = 'NO'
    )
    or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_entries'
        and column_name = 'register_id' and udt_name = 'uuid' and is_nullable = 'NO'
    )
    or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_entries'
        and column_name = 'amount_minor' and udt_name = 'int8' and is_nullable = 'NO'
    )
    or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_entries'
        and column_name = 'created_by' and udt_name = 'uuid' and is_nullable = 'NO'
    ) then
    raise exception 'Kassenbuch table shape differs from the reviewed schema; no changes were applied';
  end if;

  if not exists (
      select 1 from pg_catalog.pg_class where oid = registers_table and relrowsecurity
    ) or not exists (
      select 1 from pg_catalog.pg_class where oid = entries_table and relrowsecurity
    ) or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)') is null
    or not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_assert_access(uuid,boolean)')
        and p.prosecdef and p.prosrc ilike '%owner_id = auth.uid()%'
        and p.prosrc ilike '%workspace_addon_activations%'
        and p.prosrc ilike '%kassenbuch-de%'
    )
    or not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_assert_nonnegative(uuid,uuid)')
        and p.prosecdef and p.prosrc ilike '%balance_minor < 0%'
    )
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = entries_table and not t.tgisinternal
        and t.tgenabled <> 'D' and t.tgname = 'cash_book_entries_append_only'
        and exists (
          select 1 from pg_catalog.pg_proc p
          where p.oid = t.tgfoid and p.proname = 'cash_book_guard_entry_append_only'
        )
    )
    or not exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = registers_table and not t.tgisinternal
        and t.tgenabled <> 'D' and t.tgname = 'cash_book_registers_identity'
        and exists (
          select 1 from pg_catalog.pg_proc p
          where p.oid = t.tgfoid and p.proname = 'cash_book_guard_register_identity'
        )
    )
    or exists (
      select 1 from pg_catalog.pg_policies p
      where p.schemaname = 'public'
        and p.tablename in ('cash_book_registers', 'cash_book_entries')
        and p.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    )
    or has_table_privilege('anon', registers_table, 'INSERT')
    or has_table_privilege('anon', registers_table, 'UPDATE')
    or has_table_privilege('anon', registers_table, 'DELETE')
    or has_table_privilege('anon', entries_table, 'INSERT')
    or has_table_privilege('anon', entries_table, 'UPDATE')
    or has_table_privilege('anon', entries_table, 'DELETE')
    or has_table_privilege('authenticated', registers_table, 'INSERT')
    or has_table_privilege('authenticated', registers_table, 'UPDATE')
    or has_table_privilege('authenticated', registers_table, 'DELETE')
    or has_table_privilege('authenticated', entries_table, 'INSERT')
    or has_table_privilege('authenticated', entries_table, 'UPDATE')
    or has_table_privilege('authenticated', entries_table, 'DELETE')
    or has_table_privilege('service_role', registers_table, 'INSERT')
    or has_table_privilege('service_role', registers_table, 'UPDATE')
    or has_table_privilege('service_role', registers_table, 'DELETE')
    or has_table_privilege('service_role', entries_table, 'INSERT')
    or has_table_privilege('service_role', entries_table, 'UPDATE')
    or has_table_privilege('service_role', entries_table, 'DELETE')
    or exists (
      select 1 from information_schema.column_privileges cp
      where cp.table_schema = 'public'
        and cp.table_name in ('cash_book_registers', 'cash_book_entries')
        and cp.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
        and cp.privilege_type in ('INSERT', 'UPDATE', 'DELETE')
    ) then
    raise exception 'Kassenbuch RLS, append-only protection, write grants or reviewed authorization helpers differ; no changes were applied';
  end if;

  if (
    to_regprocedure('public.cash_book_create_register_v1(uuid,text,text)') is not null
    and not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_create_register_v1(uuid,text,text)')
        and pg_catalog.pg_get_function_result(p.oid) = 'uuid'
    )
  ) or (
    to_regprocedure('public.cash_book_set_register_active_v1(uuid,uuid,boolean)') is not null
    and not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_set_register_active_v1(uuid,uuid,boolean)')
        and pg_catalog.pg_get_function_result(p.oid) = 'void'
    )
  ) or (
    to_regprocedure('public.cash_book_post_entry_v1(uuid,uuid,text,date,bigint,text,text,text,boolean)') is not null
    and not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_post_entry_v1(uuid,uuid,text,date,bigint,text,text,text,boolean)')
        and pg_catalog.pg_get_function_result(p.oid) = 'uuid'
    )
  ) or (
    to_regprocedure('public.cash_book_correct_entry_v1(uuid,uuid,uuid,date,text,bigint,text,text,text,text)') is not null
    and not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure('public.cash_book_correct_entry_v1(uuid,uuid,uuid,date,text,bigint,text,text,text,text)')
        and pg_catalog.pg_get_function_result(p.oid) = 'TABLE(reversal_id uuid, replacement_id uuid)'
    )
  ) then
    raise exception 'An existing Kassenbuch RPC has an incompatible return type; no RPC was replaced';
  end if;
end;
$preflight$;

create or replace function public.cash_book_create_register_v1(
  p_company_id uuid,
  p_name text,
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
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Invalid register name' using errcode = '22023';
  end if;
  if p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid register currency' using errcode = '22023';
  end if;

  insert into public.cash_book_registers (company_id, name, currency, created_by)
  values (p_company_id, btrim(p_name), upper(btrim(p_currency)), actor_id)
  returning id into new_register_id;
  return new_register_id;
end;
$function$;

create or replace function public.cash_book_set_register_active_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.cash_book_assert_access(p_company_id, true);
  perform 1
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then
    raise exception 'Cash register not found' using errcode = 'P0002';
  end if;

  update public.cash_book_registers
  set active = p_active
  where company_id = p_company_id and id = p_register_id;
end;
$function$;

create or replace function public.cash_book_post_entry_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_entry_kind text,
  p_entry_date date,
  p_amount_minor bigint,
  p_description text,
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
  prior public.cash_book_entries%rowtype;
  inserted_id uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);

  select r.active into register_active
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then
    raise exception 'Cash register not found' using errcode = 'P0002';
  end if;
  if p_entry_kind is null or p_entry_kind not in ('opening', 'income', 'expense') then
    raise exception 'Entry kind must be opening, income or expense' using errcode = '22023';
  end if;
  if p_entry_date is null or p_amount_minor is null or p_amount_minor < 0
    or p_amount_minor > 9007199254740991 then
    raise exception 'Invalid amount or date' using errcode = '22023';
  end if;
  if p_entry_kind <> 'opening' and p_amount_minor = 0 then
    raise exception 'Income and expense amounts must be positive' using errcode = '22023';
  end if;
  if p_entry_kind = 'opening' and not coalesce(p_opening_confirmed, false) then
    raise exception 'Opening balance requires explicit confirmation' using errcode = '22023';
  end if;
  if p_entry_kind <> 'opening' and coalesce(p_opening_confirmed, false) then
    raise exception 'Only an opening entry can be confirmed as an opening balance' using errcode = '22023';
  end if;
  if p_description is null or length(btrim(p_description)) not between 1 and 2000
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 200
    or (p_receipt_reference is not null and length(p_receipt_reference) > 500) then
    raise exception 'Invalid description, receipt reference or request key' using errcode = '22023';
  end if;
  select e.* into prior
  from public.cash_book_entries e
  where e.company_id = p_company_id
    and e.register_id = p_register_id
    and e.idempotency_key = btrim(p_idempotency_key);
  if found then
    if prior.entry_kind = p_entry_kind
      and prior.entry_date = p_entry_date
      and prior.amount_minor = p_amount_minor
      and prior.description = btrim(p_description)
      and prior.receipt_reference is not distinct from nullif(btrim(p_receipt_reference), '')
      and prior.opening_confirmed = coalesce(p_opening_confirmed, false)
      and prior.created_by = actor_id then
      return prior.id;
    end if;
    raise exception 'Idempotency key was already used for a different posting' using errcode = '23505';
  end if;

  if not register_active then
    raise exception 'Cash register is inactive' using errcode = '55000';
  end if;
  if p_entry_kind = 'opening' and exists (
    select 1 from public.cash_book_entries e
    where e.company_id = p_company_id and e.register_id = p_register_id
  ) then
    raise exception 'Opening balance must be the first register entry' using errcode = '23505';
  end if;

  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor,
    description, receipt_reference, created_by, idempotency_key, opening_confirmed
  ) values (
    p_company_id, p_register_id, p_entry_kind, p_entry_date, p_amount_minor,
    btrim(p_description), nullif(btrim(p_receipt_reference), ''), actor_id,
    btrim(p_idempotency_key), coalesce(p_opening_confirmed, false)
  ) returning id into inserted_id;

  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  return inserted_id;
end;
$function$;

create or replace function public.cash_book_correct_entry_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_original_entry_id uuid,
  p_correction_date date,
  p_replacement_kind text,
  p_replacement_amount_minor bigint,
  p_replacement_description text,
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
  original public.cash_book_entries%rowtype;
  prior_reversal public.cash_book_entries%rowtype;
  prior_replacement public.cash_book_entries%rowtype;
  reversal_key text;
  replacement_key text;
begin
  perform public.cash_book_assert_access(p_company_id, true);

  select r.active into register_active
  from public.cash_book_registers r
  where r.company_id = p_company_id and r.id = p_register_id
  for update;
  if not found then
    raise exception 'Cash register not found' using errcode = 'P0002';
  end if;
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180 then
    raise exception 'Invalid correction request key' using errcode = '22023';
  end if;
  if p_correction_date is null or p_replacement_kind is null or p_replacement_kind not in ('income', 'expense')
    or p_replacement_amount_minor is null or p_replacement_amount_minor <= 0
    or p_replacement_amount_minor > 9007199254740991
    or p_replacement_description is null
    or length(btrim(p_replacement_description)) not between 1 and 2000
    or p_correction_reason is null
    or length(btrim(p_correction_reason)) not between 1 and 2000
    or (p_receipt_reference is not null and length(p_receipt_reference) > 500) then
    raise exception 'Invalid correction details' using errcode = '22023';
  end if;

  reversal_key := btrim(p_idempotency_key) || ':reversal';
  replacement_key := btrim(p_idempotency_key) || ':replacement';
  select e.* into prior_reversal from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id
    and e.idempotency_key = reversal_key;
  select e.* into prior_replacement from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id
    and e.idempotency_key = replacement_key;

  if found or prior_reversal.id is not null then
    if prior_reversal.id is null or prior_replacement.id is null then
      raise exception 'Partial correction idempotency state requires review' using errcode = '23505';
    end if;
    if prior_reversal.entry_kind = 'reversal'
      and prior_reversal.reverses_entry_id = p_original_entry_id
      and prior_reversal.entry_date = p_correction_date
      and prior_reversal.created_by = actor_id
      and prior_reversal.correction_reason = btrim(p_correction_reason)
      and prior_replacement.entry_kind = p_replacement_kind
      and prior_replacement.entry_date = p_correction_date
      and prior_replacement.amount_minor = p_replacement_amount_minor
      and prior_replacement.description = btrim(p_replacement_description)
      and prior_replacement.receipt_reference is not distinct from nullif(btrim(p_receipt_reference), '')
      and prior_replacement.created_by = actor_id then
      return query select prior_reversal.id, prior_replacement.id;
      return;
    end if;
    raise exception 'Idempotency key was already used for a different correction' using errcode = '23505';
  end if;

  if not register_active then
    raise exception 'Cash register is inactive' using errcode = '55000';
  end if;

  select e.* into original
  from public.cash_book_entries e
  where e.company_id = p_company_id and e.register_id = p_register_id
    and e.id = p_original_entry_id
  for update;
  if not found then
    raise exception 'Original cash-book entry not found' using errcode = 'P0002';
  end if;
  if original.entry_kind = 'reversal' then
    raise exception 'A reversal cannot be corrected again' using errcode = '22023';
  end if;
  if p_correction_date < original.entry_date then
    raise exception 'Correction cannot predate the original entry' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.cash_book_entries e
    where e.company_id = p_company_id and e.register_id = p_register_id
      and e.reverses_entry_id = original.id
  ) then
    raise exception 'Entry already has a reversal' using errcode = '23505';
  end if;

  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor, description,
    created_by, idempotency_key, opening_confirmed, reverses_entry_id, correction_reason
  ) values (
    p_company_id, p_register_id, 'reversal', p_correction_date, original.amount_minor,
    left('Reversal: ' || original.description, 2000), actor_id, reversal_key,
    false, original.id, btrim(p_correction_reason)
  ) returning id into reversal_id;

  insert into public.cash_book_entries (
    company_id, register_id, entry_kind, entry_date, amount_minor, description,
    receipt_reference, created_by, idempotency_key, opening_confirmed
  ) values (
    p_company_id, p_register_id, p_replacement_kind, p_correction_date,
    p_replacement_amount_minor, btrim(p_replacement_description),
    nullif(btrim(p_receipt_reference), ''), actor_id, replacement_key, false
  ) returning id into replacement_id;

  perform public.cash_book_assert_nonnegative(p_company_id, p_register_id);
  return next;
end;
$function$;

revoke all on function public.cash_book_create_register_v1(uuid, text, text) from public, anon;
revoke all on function public.cash_book_set_register_active_v1(uuid, uuid, boolean) from public, anon;
revoke all on function public.cash_book_post_entry_v1(uuid, uuid, text, date, bigint, text, text, text, boolean) from public, anon;
revoke all on function public.cash_book_correct_entry_v1(uuid, uuid, uuid, date, text, bigint, text, text, text, text) from public, anon;
grant execute on function public.cash_book_create_register_v1(uuid, text, text) to authenticated;
grant execute on function public.cash_book_set_register_active_v1(uuid, uuid, boolean) to authenticated;
grant execute on function public.cash_book_post_entry_v1(uuid, uuid, text, date, bigint, text, text, text, boolean) to authenticated;
grant execute on function public.cash_book_correct_entry_v1(uuid, uuid, uuid, date, text, bigint, text, text, text, text) to authenticated;

comment on function public.cash_book_create_register_v1(uuid, text, text) is 'Creates a workspace cash register only for its owner while Kassenbuch DE is enabled.';
comment on function public.cash_book_set_register_active_v1(uuid, uuid, boolean) is 'Activates or deactivates a cash register without deleting its history.';
comment on function public.cash_book_post_entry_v1(uuid, uuid, text, date, bigint, text, text, text, boolean) is 'Atomically posts one cash entry with workspace locking, idempotency and non-negative chronological balance validation.';
comment on function public.cash_book_correct_entry_v1(uuid, uuid, uuid, date, text, bigint, text, text, text, text) is 'Atomically appends a linked reversal and replacement; it never edits a posted entry.';
