


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."activate_mailbox_connection_limited"("p_company_id" "uuid", "p_connection_id" "uuid", "p_max_connections" integer) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_count integer;
  v_status text;
begin
  if p_max_connections not between 1 and 4 then
    raise exception using errcode = '22023', message = 'invalid_mailbox_limit';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text, 7319));
  select status into v_status from public.mailbox_connections
    where id = p_connection_id and company_id = p_company_id for update;
  if v_status is null then return false; end if;
  if v_status <> 'plan_restricted' then return true; end if;
  select count(*) into v_count from public.mailbox_connections
    where company_id = p_company_id
      and status in ('connected', 'reconnect_required', 'error');
  if v_count >= p_max_connections then
    raise exception using errcode = 'P0001', message = 'mailbox_limit_reached';
  end if;
  update public.mailbox_connections set status = 'connected', last_error_code = null
    where id = p_connection_id and company_id = p_company_id;
  return true;
end;
$$;


ALTER FUNCTION "public"."activate_mailbox_connection_limited"("p_company_id" "uuid", "p_connection_id" "uuid", "p_max_connections" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_billing_subscription_event_v1"("p_company_id" "uuid", "p_provider" "text", "p_provider_subscription_id" "text", "p_billing_customer_id" "uuid", "p_provider_price_id" "text", "p_plan" "text", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_provider_event_at" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."apply_billing_subscription_event_v1"("p_company_id" "uuid", "p_provider" "text", "p_provider_subscription_id" "text", "p_billing_customer_id" "uuid", "p_provider_price_id" "text", "p_plan" "text", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_provider_event_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_billing_subscription_to_app_access"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.status in ('trialing', 'active') then
    insert into public.app_access (
      company_id,
      tier,
      manual_override,
      active,
      expires_at,
      updated_at
    )
    values (
      new.company_id,
      new.plan,
      false,
      true,
      new.current_period_end,
      now()
    )
    on conflict (company_id) do update
    set
      tier = excluded.tier,
      manual_override = false,
      active = true,
      expires_at = excluded.expires_at,
      updated_at = now();
  elsif new.status in ('cancelled', 'expired')
    or (
      new.status = 'past_due'
      and new.current_period_end is not null
      and new.current_period_end < now()
    )
  then
    update public.app_access
    set
      active = false,
      expires_at = coalesce(new.current_period_end, now()),
      updated_at = now()
    where company_id = new.company_id
      and manual_override = false;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."apply_billing_subscription_to_app_access"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_adjust_reconciliation_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_reconciliation_id" "uuid", "p_adjustment_date" "date", "p_description" "text", "p_reason" "text", "p_idempotency_key" "text") RETURNS TABLE("adjustment_id" "uuid", "ledger_entry_id" "uuid", "entry_kind" "text", "amount_minor" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_adjust_reconciliation_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_reconciliation_id" "uuid", "p_adjustment_date" "date", "p_description" "text", "p_reason" "text", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_adjust_reconciliation_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_reconciliation_id" "uuid", "p_adjustment_date" "date", "p_description" "text", "p_reason" "text", "p_idempotency_key" "text") IS 'Posts one explicitly authorized income/expense adjustment for a count discrepancy; it never runs during reconciliation itself.';



CREATE OR REPLACE FUNCTION "public"."cash_book_assert_access"("p_company_id" "uuid", "p_require_enabled" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_assert_access"("p_company_id" "uuid", "p_require_enabled" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_assert_access"("p_company_id" "uuid", "p_require_enabled" boolean) IS 'Checks workspace ownership, addon activation and current account entitlement; write operations share-lock entitlement state and require explicit selection when over limit.';



CREATE OR REPLACE FUNCTION "public"."cash_book_assert_nonnegative"("p_company_id" "uuid", "p_register_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_assert_nonnegative"("p_company_id" "uuid", "p_register_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_attach_receipt_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text") RETURNS TABLE("receipt_id" "uuid", "storage_path" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  actor_id uuid := auth.uid();
  prior public.cash_book_receipt_attachments%rowtype;
  inserted_id uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  perform 1 from public.cash_book_registers r
    where r.company_id = p_company_id and r.id = p_register_id for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;
  if p_storage_path is null or p_storage_path not like p_company_id::text || '/cash-book/' || p_register_id::text || '/' || p_entry_id::text || '/%'
    or p_original_filename is null or length(btrim(p_original_filename)) not between 1 and 255
    or p_content_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
    or p_size_bytes not between 1 and 10485760
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180 then
    raise exception 'Invalid cash-book receipt metadata' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.cash_book_entries e
    where e.company_id = p_company_id and e.register_id = p_register_id and e.id = p_entry_id
  ) then raise exception 'Cash-book entry not found' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from storage.objects o where o.bucket_id = 'cash-book-receipts' and o.name = p_storage_path
  ) then raise exception 'Cash-book receipt object is missing' using errcode = 'P0002'; end if;

  select a.* into prior from public.cash_book_receipt_attachments a
  where a.company_id = p_company_id and a.register_id = p_register_id
    and a.idempotency_key = btrim(p_idempotency_key);
  if found then
    if prior.entry_id = p_entry_id and prior.original_filename = btrim(p_original_filename)
      and prior.content_type = p_content_type and prior.size_bytes = p_size_bytes and prior.uploaded_by = actor_id then
      return query select prior.id, prior.storage_path;
      return;
    end if;
    raise exception 'Receipt idempotency key was reused with different metadata' using errcode = '23505';
  end if;

  insert into public.cash_book_receipt_attachments (
    company_id, register_id, entry_id, storage_path, original_filename,
    content_type, size_bytes, uploaded_by, idempotency_key
  ) values (
    p_company_id, p_register_id, p_entry_id, p_storage_path, btrim(p_original_filename),
    p_content_type, p_size_bytes, actor_id, btrim(p_idempotency_key)
  ) returning id into inserted_id;
  return query select inserted_id, p_storage_path;
end;
$$;


ALTER FUNCTION "public"."cash_book_attach_receipt_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_attach_receipt_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text") IS 'Attaches one verified existing private receipt object to a posted entry in an activated workspace; no replacement or delete path exists.';



CREATE OR REPLACE FUNCTION "public"."cash_book_attach_receipt_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text", "p_receipt_date" "date", "p_external_receipt_number" "text", "p_receipt_description" "text", "p_supersedes_receipt_id" "uuid" DEFAULT NULL::"uuid", "p_change_reason" "text" DEFAULT NULL::"text") RETURNS TABLE("receipt_id" "uuid", "storage_path" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  actor_id uuid := auth.uid();
  attached public.cash_book_receipt_attachments%rowtype;
  prior public.cash_book_receipt_details%rowtype;
  receipt uuid;
  saved_path text;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if p_receipt_date is null
    or (p_external_receipt_number is not null and length(btrim(p_external_receipt_number)) not between 1 and 120)
    or p_receipt_description is null or length(btrim(p_receipt_description)) not between 1 and 1000
    or (p_supersedes_receipt_id is null and p_change_reason is not null)
    or (p_supersedes_receipt_id is not null and length(btrim(coalesce(p_change_reason, ''))) not between 1 and 1000) then
    raise exception 'Invalid cash-book receipt details' using errcode = '22023';
  end if;

  -- The existing v1 upload RPC locks the register and validates the private
  -- object, workspace, entry, MIME metadata and idempotency key.
  select result.receipt_id, result.storage_path into receipt, saved_path
  from public.cash_book_attach_receipt_v1(
    p_company_id, p_register_id, p_entry_id, p_storage_path, p_original_filename,
    p_content_type, p_size_bytes, p_idempotency_key
  ) as result;
  select a.* into attached from public.cash_book_receipt_attachments a
  where a.company_id = p_company_id and a.register_id = p_register_id and a.id = receipt
  for update;
  if not found then raise exception 'Receipt attachment was not persisted' using errcode = 'P0002'; end if;

  select d.* into prior from public.cash_book_receipt_details d
  where d.receipt_id = receipt for update;
  if found then
    if prior.entry_id = p_entry_id and prior.receipt_date = p_receipt_date
      and prior.external_receipt_number is not distinct from nullif(btrim(p_external_receipt_number), '')
      and prior.receipt_description = btrim(p_receipt_description)
      and prior.supersedes_receipt_id is not distinct from p_supersedes_receipt_id
      and prior.change_reason is not distinct from nullif(btrim(p_change_reason), '')
      and prior.created_by = actor_id then
      return query select receipt, saved_path;
      return;
    end if;
    raise exception 'Receipt idempotency key was reused with different document details' using errcode = '23505';
  end if;

  if p_supersedes_receipt_id is not null then
    perform 1 from public.cash_book_receipt_attachments a
    where a.company_id = p_company_id and a.register_id = p_register_id
      and a.entry_id = p_entry_id and a.id = p_supersedes_receipt_id
    for update;
    if not found then raise exception 'Receipt to supersede must belong to this posting' using errcode = 'P0002'; end if;
    if exists (select 1 from public.cash_book_receipt_details d
      where d.company_id = p_company_id and d.register_id = p_register_id
        and d.supersedes_receipt_id = p_supersedes_receipt_id) then
      raise exception 'Receipt was already superseded; link to the current document instead' using errcode = '23505';
    end if;
  end if;

  insert into public.cash_book_receipt_details (
    receipt_id, company_id, register_id, entry_id, receipt_date, external_receipt_number,
    receipt_description, supersedes_receipt_id, change_reason, created_by
  ) values (
    receipt, p_company_id, p_register_id, p_entry_id, p_receipt_date,
    nullif(btrim(p_external_receipt_number), ''), btrim(p_receipt_description),
    p_supersedes_receipt_id, nullif(btrim(p_change_reason), ''), actor_id
  );
  return query select receipt, saved_path;
end;
$$;


ALTER FUNCTION "public"."cash_book_attach_receipt_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text", "p_receipt_date" "date", "p_external_receipt_number" "text", "p_receipt_description" "text", "p_supersedes_receipt_id" "uuid", "p_change_reason" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_attach_receipt_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text", "p_receipt_date" "date", "p_external_receipt_number" "text", "p_receipt_description" "text", "p_supersedes_receipt_id" "uuid", "p_change_reason" "text") IS 'Adds one private receipt and immutable document metadata; multiple documents are allowed and replacements append a linked successor without deleting history.';



CREATE OR REPLACE FUNCTION "public"."cash_book_can_read_v1"("p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.companies c
      where c.id = p_company_id
        and c.owner_id = auth.uid()
    )
    and exists (
      select 1
      from public.workspace_addon_activations a
      where a.company_id = p_company_id
        and a.addon_id = 'kassenbuch-de'
    );
$$;


ALTER FUNCTION "public"."cash_book_can_read_v1"("p_company_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_can_read_v1"("p_company_id" "uuid") IS 'Allows an authenticated workspace owner to read Kassenbuch history while an activation record exists, including after deactivation; it never grants write access.';



CREATE OR REPLACE FUNCTION "public"."cash_book_close_period_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_closed_through_date" "date", "p_idempotency_key" "text") RETURNS timestamp with time zone
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_close_period_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_closed_through_date" "date", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_close_period_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_closed_through_date" "date", "p_idempotency_key" "text") IS 'Advances a register period-close boundary atomically; it cannot be reopened.';



CREATE OR REPLACE FUNCTION "public"."cash_book_close_period_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_period_type" "text", "p_period_start" "date", "p_period_end" "date", "p_reconciliation_id" "uuid", "p_idempotency_key" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_close_period_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_period_type" "text", "p_period_start" "date", "p_period_end" "date", "p_reconciliation_id" "uuid", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_close_period_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_period_type" "text", "p_period_start" "date", "p_period_end" "date", "p_reconciliation_id" "uuid", "p_idempotency_key" "text") IS 'Immutable closing snapshots report internal cash transfers separately from business cash income and expenses.';



CREATE OR REPLACE FUNCTION "public"."cash_book_correct_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") RETURNS TABLE("reversal_id" "uuid", "replacement_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_correct_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_correct_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") IS 'Atomically appends a linked reversal and replacement; it never edits a posted entry.';



CREATE OR REPLACE FUNCTION "public"."cash_book_correct_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") RETURNS TABLE("reversal_id" "uuid", "replacement_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_correct_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_create_register_details_v1"("p_company_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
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
$_$;


ALTER FUNCTION "public"."cash_book_create_register_details_v1"("p_company_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_create_register_v1"("p_company_id" "uuid", "p_name" "text", "p_currency" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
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
$_$;


ALTER FUNCTION "public"."cash_book_create_register_v1"("p_company_id" "uuid", "p_name" "text", "p_currency" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_create_register_v1"("p_company_id" "uuid", "p_name" "text", "p_currency" "text") IS 'Creates a workspace cash register only for its owner while Kassenbuch DE is enabled.';



CREATE OR REPLACE FUNCTION "public"."cash_book_get_register_balances_v1"("p_company_id" "uuid") RETURNS TABLE("register_id" "uuid", "opening_date" "date", "closing_balance_minor" "text", "has_entries" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_get_register_balances_v1"("p_company_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_get_register_balances_v1"("p_company_id" "uuid") IS 'Returns register-local currency balances derived from ledger entries; access remains available for an installed but deactivated addon.';



CREATE OR REPLACE FUNCTION "public"."cash_book_guard_entry_append_only"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'Cash-book postings are append-only; use a correction operation'
    using errcode = '55000';
end;
$$;


ALTER FUNCTION "public"."cash_book_guard_entry_append_only"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_guard_history_immutable"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'Cash-book reconciliation and period-close history is immutable' using errcode = '55000';
end;
$$;


ALTER FUNCTION "public"."cash_book_guard_history_immutable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_guard_receipt_details_immutable"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'Cash-book receipt details are append-only; attach a new linked receipt record' using errcode = '55000';
end;
$$;


ALTER FUNCTION "public"."cash_book_guard_receipt_details_immutable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_guard_receipt_immutable"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'Cash-book receipt attachments are immutable' using errcode = '55000';
end;
$$;


ALTER FUNCTION "public"."cash_book_guard_receipt_immutable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_guard_register_identity"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_guard_register_identity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_guard_transfer_append_only"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'Cash transfer history is append-only' using errcode = '55000';
end;
$$;


ALTER FUNCTION "public"."cash_book_guard_transfer_append_only"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_post_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean DEFAULT false) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_post_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_post_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) IS 'Atomically posts one cash entry with workspace locking, idempotency and non-negative chronological balance validation.';



CREATE OR REPLACE FUNCTION "public"."cash_book_post_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean DEFAULT false) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_post_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_reconcile_denominations_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_denomination_snapshot" "jsonb", "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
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
$_$;


ALTER FUNCTION "public"."cash_book_reconcile_denominations_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_denomination_snapshot" "jsonb", "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_reconcile_denominations_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_denomination_snapshot" "jsonb", "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") IS 'Records an EUR cash denomination count atomically with the locked exact ledger balance; never changes cash postings.';



CREATE OR REPLACE FUNCTION "public"."cash_book_reconcile_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_reconcile_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_reconcile_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") IS 'Records an authorized physical count against the locked, exact ledger balance without changing postings.';



CREATE OR REPLACE FUNCTION "public"."cash_book_require_opening_first"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if new.entry_kind <> 'opening' and not exists (
    select 1 from public.cash_book_entries e
    where e.company_id = new.company_id and e.register_id = new.register_id
  ) then
    raise exception 'The confirmed opening balance must be the first register entry' using errcode = '23514';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."cash_book_require_opening_first"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_save_settings_v1"("p_company_id" "uuid", "p_default_register_id" "uuid", "p_default_reporting_period" "text", "p_receipt_number_prefix" "text", "p_receipt_number_width" smallint, "p_print_density" "text", "p_csv_format" "text", "p_reconciliation_input" "text", "p_fiscal_year_start_month" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  saved public.cash_book_settings%rowtype;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if auth.uid() is null then
    raise exception 'Authenticated actor is required to save cash-book settings' using errcode = '42501';
  end if;
  if p_default_register_id is not null and not exists (
    select 1 from public.cash_book_registers r
    where r.company_id = p_company_id and r.id = p_default_register_id and r.active
  ) then
    raise exception 'Default cash register must be active in the authorized workspace' using errcode = '22023';
  end if;

  insert into public.cash_book_settings (
    company_id, default_register_id, default_reporting_period,
    receipt_number_prefix, receipt_number_width, print_density,
    csv_format, reconciliation_input, fiscal_year_start_month, updated_by
  ) values (
    p_company_id, p_default_register_id, p_default_reporting_period,
    p_receipt_number_prefix, p_receipt_number_width, p_print_density,
    p_csv_format, p_reconciliation_input, p_fiscal_year_start_month, auth.uid()
  )
  on conflict (company_id) do update set
    default_register_id = excluded.default_register_id,
    default_reporting_period = excluded.default_reporting_period,
    receipt_number_prefix = excluded.receipt_number_prefix,
    receipt_number_width = excluded.receipt_number_width,
    print_density = excluded.print_density,
    csv_format = excluded.csv_format,
    reconciliation_input = excluded.reconciliation_input,
    fiscal_year_start_month = excluded.fiscal_year_start_month
  returning * into saved;

  return jsonb_build_object(
    'default_register_id', saved.default_register_id,
    'default_reporting_period', saved.default_reporting_period,
    'receipt_number_prefix', saved.receipt_number_prefix,
    'receipt_number_width', saved.receipt_number_width,
    'print_density', saved.print_density,
    'csv_format', saved.csv_format,
    'reconciliation_input', saved.reconciliation_input,
    'fiscal_year_start_month', saved.fiscal_year_start_month,
    'updated_at', saved.updated_at,
    'updated_by', saved.updated_by
  );
end;
$$;


ALTER FUNCTION "public"."cash_book_save_settings_v1"("p_company_id" "uuid", "p_default_register_id" "uuid", "p_default_reporting_period" "text", "p_receipt_number_prefix" "text", "p_receipt_number_width" smallint, "p_print_density" "text", "p_csv_format" "text", "p_reconciliation_input" "text", "p_fiscal_year_start_month" smallint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_set_register_active_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_active" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_set_register_active_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_active" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_set_register_active_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_active" boolean) IS 'Activates or deactivates a cash register without deleting its history.';



CREATE OR REPLACE FUNCTION "public"."cash_book_settings_access_v1"("p_company_id" "uuid", "p_require_enabled" boolean) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  perform public.cash_book_assert_access(p_company_id, p_require_enabled);
  return true;
exception
  when insufficient_privilege then return false;
end;
$$;


ALTER FUNCTION "public"."cash_book_settings_access_v1"("p_company_id" "uuid", "p_require_enabled" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_settings_audit_v1"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null then
    raise exception 'Authenticated actor is required to save cash-book settings' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'Cash-book settings cannot move between workspaces' using errcode = '55000';
  end if;
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  return new;
end;
$$;


ALTER FUNCTION "public"."cash_book_settings_audit_v1"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cash_book_transfer_between_registers_v1"("p_company_id" "uuid", "p_source_register_id" "uuid", "p_destination_register_id" "uuid", "p_transfer_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_reversal_of_transfer_id" "uuid" DEFAULT NULL::"uuid", "p_correction_reason" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_transfer_between_registers_v1"("p_company_id" "uuid", "p_source_register_id" "uuid", "p_destination_register_id" "uuid", "p_transfer_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_reversal_of_transfer_id" "uuid", "p_correction_reason" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_transfer_between_registers_v1"("p_company_id" "uuid", "p_source_register_id" "uuid", "p_destination_register_id" "uuid", "p_transfer_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_reversal_of_transfer_id" "uuid", "p_correction_reason" "text") IS 'Atomically appends linked outgoing/incoming entries under deterministic register locks; optional linked reversal uses the same atomic path.';



CREATE OR REPLACE FUNCTION "public"."cash_book_update_register_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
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
$_$;


ALTER FUNCTION "public"."cash_book_update_register_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."cash_book_update_register_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") IS 'Updates register metadata for its workspace owner; database trigger blocks currency changes after the first ledger entry.';



CREATE OR REPLACE FUNCTION "public"."cash_book_validate_entry_date"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."cash_book_validate_entry_date"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."company_has_unlimited_clients"("p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1
    from public.app_access aa
    where aa.company_id = p_company_id
      and aa.active = true
      and aa.tier in ('pro', 'business')
      and (aa.expires_at is null or aa.expires_at > now())
  );
$$;


ALTER FUNCTION "public"."company_has_unlimited_clients"("p_company_id" "uuid") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."time_entries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "description" "text",
    "hours" numeric(10,2) NOT NULL,
    "date" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "company_id" "uuid" NOT NULL,
    "timer_started_at" timestamp with time zone,
    "timer_completed_at" timestamp with time zone
);


ALTER TABLE "public"."time_entries" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."complete_active_timer"("p_timer_id" "uuid") RETURNS "public"."time_entries"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  timer_row public.active_timers%rowtype;
  inserted_entry public.time_entries%rowtype;
  total_seconds integer;
begin
  select *
  into timer_row
  from public.active_timers
  where id = p_timer_id
    and user_id = auth.uid();

  if not found then
    raise exception 'Active timer not found or access denied'
      using errcode = 'P0001';
  end if;

  total_seconds := timer_row.accumulated_seconds
    + case
        when timer_row.paused_at is null
          then greatest(0, floor(extract(epoch from (now() - timer_row.started_at)))::integer)
        else 0
      end;

  insert into public.time_entries (
    user_id,
    company_id,
    description,
    hours,
    date
  )
  values (
    timer_row.user_id,
    timer_row.company_id,
    timer_row.description,
    round((total_seconds / 3600.0)::numeric, 2),
    now()::date
  )
  returning *
  into inserted_entry;

  delete from public.active_timers
  where id = timer_row.id;

  return inserted_entry;
end;
$$;


ALTER FUNCTION "public"."complete_active_timer"("p_timer_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_mailbox_connection_limited"("p_company_id" "uuid", "p_max_connections" integer, "p_provider" "text", "p_account_email" "text", "p_display_name" "text", "p_provider_account_id" "text", "p_access_token_encrypted" "text", "p_refresh_token_encrypted" "text", "p_access_token_expires_at" timestamp with time zone, "p_granted_scopes" "text"[], "p_credentials_encrypted" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_id uuid;
  v_existing uuid;
  v_existing_status text;
  v_count integer;
  v_email text := lower(btrim(p_account_email));
begin
  if p_max_connections not between 1 and 4 then
    raise exception using errcode = '22023', message = 'invalid_mailbox_limit';
  end if;
  if p_provider not in ('google', 'microsoft', 'imap') then
    raise exception using errcode = '22023', message = 'invalid_mailbox_provider';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text, 7319));

  select id, status into v_existing, v_existing_status
  from public.mailbox_connections
  where company_id = p_company_id and provider = p_provider
    and lower(btrim(provider_account_email)) = v_email
  for update;

  if v_existing is null or v_existing_status not in ('connected', 'reconnect_required', 'error') then
    select count(*) into v_count
    from public.mailbox_connections
    where company_id = p_company_id
      and status in ('connected', 'reconnect_required', 'error');
    if v_count >= p_max_connections then
      raise exception using errcode = 'P0001', message = 'mailbox_limit_reached';
    end if;
  end if;

  if v_existing is null then

    insert into public.mailbox_connections (
      company_id, provider, provider_account_email, display_name, provider_account_id,
      access_token_encrypted, refresh_token_encrypted, access_token_expires_at,
      granted_scopes, credentials_encrypted, status, last_successful_connection_at
    ) values (
      p_company_id, p_provider, v_email, nullif(btrim(p_display_name), ''),
      nullif(p_provider_account_id, ''), p_access_token_encrypted,
      p_refresh_token_encrypted, p_access_token_expires_at,
      coalesce(p_granted_scopes, '{}'::text[]), p_credentials_encrypted,
      'connected', now()
    ) returning id into v_id;
  else
    update public.mailbox_connections set
      display_name = nullif(btrim(p_display_name), ''),
      provider_account_id = nullif(p_provider_account_id, ''),
      access_token_encrypted = p_access_token_encrypted,
      refresh_token_encrypted = p_refresh_token_encrypted,
      access_token_expires_at = p_access_token_expires_at,
      granted_scopes = coalesce(p_granted_scopes, '{}'::text[]),
      credentials_encrypted = p_credentials_encrypted,
      status = 'connected', last_error_code = null,
      last_successful_connection_at = now()
    where id = v_existing returning id into v_id;
  end if;

  return v_id;
end;
$$;


ALTER FUNCTION "public"."create_mailbox_connection_limited"("p_company_id" "uuid", "p_max_connections" integer, "p_provider" "text", "p_account_email" "text", "p_display_name" "text", "p_provider_account_id" "text", "p_access_token_encrypted" "text", "p_refresh_token_encrypted" "text", "p_access_token_expires_at" timestamp with time zone, "p_granted_scopes" "text"[], "p_credentials_encrypted" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."create_mailbox_connection_limited"("p_company_id" "uuid", "p_max_connections" integer, "p_provider" "text", "p_account_email" "text", "p_display_name" "text", "p_provider_account_id" "text", "p_access_token_encrypted" "text", "p_refresh_token_encrypted" "text", "p_access_token_expires_at" timestamp with time zone, "p_granted_scopes" "text"[], "p_credentials_encrypted" "text") IS 'Atomic per-workspace mailbox slot allocation. Callable only by service_role after application owner/plan authorization.';



CREATE OR REPLACE FUNCTION "public"."enforce_active_timer_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  active_timer_count integer;
begin
  select count(*)
  into active_timer_count
  from public.active_timers
  where user_id = new.user_id;

  if active_timer_count >= 7 then
    raise exception 'Maximum of 7 active timers allowed per user'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_active_timer_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_free_client_monthly_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  monthly_count integer;
begin
  if public.company_has_unlimited_clients(new.company_id) then
    return new;
  end if;

  select count(*)
  into monthly_count
  from public.clients c
  where c.company_id = new.company_id
    and c.created_at >= date_trunc('month', now())
    and c.created_at < date_trunc('month', now()) + interval '1 month';

  if monthly_count >= 25 then
    raise exception 'Free plan limit reached: 25 client records per month'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_free_client_monthly_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_invoice_contract_scope"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  contract_client_id uuid;
begin
  if new.contract_id is null then
    return new;
  end if;

  select client_id
  into contract_client_id
  from public.contracts
  where id = new.contract_id
    and company_id = new.company_id;

  if not found then
    raise exception 'Contract not found in invoice workspace' using errcode = '23503';
  end if;

  if contract_client_id is not null and new.client_id is distinct from contract_client_id then
    raise exception 'Invoice client must match contract client' using errcode = '23514';
  end if;

  return new;
end
$$;


ALTER FUNCTION "public"."enforce_invoice_contract_scope"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_max_7_active_timers"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  active_count integer;
begin
  select count(*)
  into active_count
  from public.active_timers
  where user_id = new.user_id;

  if active_count >= 7 then
    raise exception 'Maximum of 7 active timers allowed per user'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_max_7_active_timers"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_workspace_entitlement_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  workspace_count integer;
  highest_plan_rank integer := 0;
  workspace_limit integer;
begin
  -- Serialize workspace creation per owner so parallel requests cannot both pass.
  perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text, 0));

  if exists (
    select 1
    from public.admin_accounts admin_account
    where admin_account.user_id = new.owner_id
  ) then
    return new;
  end if;

  select coalesce(max(entitlement.plan_rank), 0)
  into highest_plan_rank
  from (
    select case access.tier
      when 'business' then 3
      when 'pro' then 2
      when 'starter' then 1
      else 0
    end as plan_rank
    from public.app_access access
    join public.companies company on company.id = access.company_id
    where company.owner_id = new.owner_id
      and access.active = true
      and (access.expires_at is null or access.expires_at > now())

    union all

    select case subscription.plan
      when 'business' then 3
      when 'pro' then 2
      when 'starter' then 1
      else 0
    end as plan_rank
    from public.billing_subscriptions subscription
    join public.companies company on company.id = subscription.company_id
    where company.owner_id = new.owner_id
      and subscription.status in ('trialing', 'active')
      and (subscription.current_period_end is null or subscription.current_period_end > now())
  ) entitlement;

  -- Mirrors the audited application definitions: Free 1, Starter 2,
  -- Pro/Business unlimited. Update both this guard and src/lib/billing/plans.ts
  -- together if product limits intentionally change later.
  workspace_limit := case highest_plan_rank
    when 0 then 1
    when 1 then 2
    else null
  end;

  if workspace_limit is null then
    return new;
  end if;

  select count(*)::integer
  into workspace_count
  from public.companies company
  where company.owner_id = new.owner_id;

  if workspace_count >= workspace_limit then
    raise exception using
      errcode = 'P0001',
      message = 'workspace_limit_reached';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_workspace_entitlement_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_standard_addon_activation_limit_v1"("p_owner_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."get_standard_addon_activation_limit_v1"("p_owner_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."guard_contract_finalized_immutability"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' or old.finalized_at is not null then
      raise exception 'Finalized or archived contracts cannot be deleted'
        using errcode = '55000';
    end if;
    return old;
  end if;

  -- Status or timestamp tampering must not reopen a previously finalized row.
  if old.status <> 'draft' or old.finalized_at is not null then
    if new.status = 'draft' then
      raise exception 'Finalized contracts cannot return to draft'
        using errcode = '55000';
    end if;

    if old.status = 'archived' and new.status <> 'archived' then
      raise exception 'Archived contracts cannot be reopened'
        using errcode = '55000';
    end if;

    if old.status = 'finalized' and new.status not in ('finalized', 'archived') then
      raise exception 'Invalid finalized contract status transition'
        using errcode = '55000';
    end if;

    if old.status = 'draft' and new.status not in ('finalized', 'archived') then
      raise exception 'A draft with a finalization timestamp cannot be reopened'
        using errcode = '55000';
    end if;

    -- Only the lifecycle status and database-managed timestamps may change.
    if (to_jsonb(new) - array['status', 'updated_at', 'archived_at'])
      is distinct from
       (to_jsonb(old) - array['status', 'updated_at', 'archived_at']) then
      raise exception 'Finalized contract content is immutable'
        using errcode = '55000';
    end if;

    new.finalized_at := old.finalized_at;
    if new.status = 'archived' then
      new.archived_at := coalesce(old.archived_at, pg_catalog.now());
    else
      new.archived_at := old.archived_at;
    end if;
    return new;
  end if;

  -- Draft content remains editable. Finalization time is database-authored;
  -- archival remains an allowed existing transition, including for drafts.
  if new.status = 'finalized' then
    new.finalized_at := pg_catalog.now();
    new.archived_at := null;
  elsif new.status = 'archived' then
    new.finalized_at := null;
    new.archived_at := coalesce(old.archived_at, pg_catalog.now());
  else
    new.finalized_at := old.finalized_at;
    new.archived_at := old.archived_at;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."guard_contract_finalized_immutability"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."guard_contract_finalized_immutability"() IS 'Keeps finalized and archived contract content immutable while allowing the established finalized-to-archived transition.';



CREATE OR REPLACE FUNCTION "public"."guard_contract_version_immutability"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
declare
  parent_status text;
  parent_finalized_at timestamptz;
  parent_found boolean;
begin
  if tg_op = 'UPDATE' and (
    new.id is distinct from old.id
    or new.contract_id is distinct from old.contract_id
    or new.company_id is distinct from old.company_id
    or new.created_at is distinct from old.created_at
    or new.created_by is distinct from old.created_by
  ) then
    raise exception 'Contract version identity and audit fields are immutable'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then
    select c.status, c.finalized_at
      into parent_status, parent_finalized_at
    from public.contracts c
    where c.id = old.contract_id
      and c.company_id = old.company_id
    for update;

    if not found then
      -- A draft contract may be deleted and cascade its draft versions.
      if pg_catalog.pg_trigger_depth() > 1 then return old; end if;
      raise exception 'Contract version parent was not found'
        using errcode = '23503';
    end if;

    if parent_status <> 'draft' or parent_finalized_at is not null then
      raise exception 'Versions of finalized or archived contracts cannot be deleted'
        using errcode = '55000';
    end if;
    return old;
  end if;

  select c.status, c.finalized_at
    into parent_status, parent_finalized_at
  from public.contracts c
  where c.id = new.contract_id
    and c.company_id = new.company_id
  for update;

  parent_found := found;
  if not parent_found then
    raise exception 'Contract version must reference a contract in the same workspace'
      using errcode = '23503';
  end if;

  if tg_op = 'UPDATE'
    and (parent_status <> 'draft' or parent_finalized_at is not null) then
    raise exception 'Versions of finalized or archived contracts are immutable'
      using errcode = '55000';
  end if;

  if new.version_kind = 'draft' and parent_status <> 'draft' then
    raise exception 'Draft versions require a draft contract'
      using errcode = '23514';
  end if;

  if new.version_kind = 'finalized' and parent_status not in ('finalized', 'archived') then
    raise exception 'Finalized versions require a finalized contract'
      using errcode = '23514';
  end if;

  if new.version_kind in ('draft', 'finalized') and (
    new.title is distinct from (select c.title from public.contracts c where c.id = new.contract_id)
    or new.generated_document is distinct from (select c.generated_document from public.contracts c where c.id = new.contract_id)
  ) then
    raise exception 'Contract version snapshot must match the saved contract document'
      using errcode = '23514';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."guard_contract_version_immutability"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."guard_contract_version_immutability"() IS 'Keeps finalized contract versions immutable and validates version workspace and saved document consistency.';



CREATE OR REPLACE FUNCTION "public"."guard_employee_number_settings_counter"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  new.number_prefix := btrim(new.number_prefix);
  if tg_op = 'UPDATE' and new.next_number < old.next_number then
    raise exception 'Employee number counter cannot be decreased' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;


ALTER FUNCTION "public"."guard_employee_number_settings_counter"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, currency)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.raw_user_meta_data->>'currency', 'USD')
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."initialize_employee_number_settings"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.employee_number_settings (company_id)
  values (new.id)
  on conflict (company_id) do nothing;
  return new;
end;
$$;


ALTER FUNCTION "public"."initialize_employee_number_settings"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_current_user_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1
    from public.admin_accounts a
    where a.user_id = auth.uid()
  );
$$;


ALTER FUNCTION "public"."is_current_user_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."lock_account_addon_entitlement_v1"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."lock_account_addon_entitlement_v1"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."owns_company"("p_company_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$select exists(select 1 from public.companies where id=p_company_id and owner_id=auth.uid())$$;


ALTER FUNCTION "public"."owns_company"("p_company_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."active_timers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "description" "text",
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "paused_at" timestamp with time zone,
    "accumulated_seconds" integer DEFAULT 0 NOT NULL,
    "first_started_at" timestamp with time zone,
    "pause_events" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "original_started_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."active_timers" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pause_active_timer"("p_timer_id" "uuid") RETURNS "public"."active_timers"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  timer_row public.active_timers%rowtype;
begin
  update public.active_timers
  set
    accumulated_seconds = accumulated_seconds + greatest(0, floor(extract(epoch from (now() - started_at)))::integer),
    paused_at = now()
  where id = p_timer_id
    and paused_at is null
    and exists (
      select 1
      from public.companies c
      where c.id = active_timers.company_id
        and c.owner_id = auth.uid()
    )
  returning *
  into timer_row;

  if not found then
    raise exception 'Active timer not found or access denied'
      using errcode = 'P0001';
  end if;

  return timer_row;
end;
$$;


ALTER FUNCTION "public"."pause_active_timer"("p_timer_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prepare_employee_number"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  settings_row public.employee_number_settings%rowtype;
  candidate text;
  candidate_number bigint;
begin
  new.employee_number := nullif(btrim(new.employee_number), '');

  select * into settings_row
  from public.employee_number_settings settings
  where settings.company_id = new.company_id
  for update;

  if not found then
    return new;
  end if;

  if settings_row.automatic_numbering then
    if tg_op = 'INSERT' and new.employee_number is not null then
      raise exception 'Manual employee numbers are disabled for this workspace' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE'
      and old.employee_number is not null
      and new.employee_number is distinct from old.employee_number then
      raise exception 'Employee numbers cannot be changed while automatic numbering is enabled' using errcode = '23514';
    end if;

    if new.employee_number is null then
      candidate_number := settings_row.next_number;
      loop
        -- Avoid lpad truncation once the counter grows beyond minimum_digits.
        candidate := settings_row.number_prefix || case
          when char_length(candidate_number::text) < settings_row.minimum_digits
            then lpad(candidate_number::text, settings_row.minimum_digits, '0')
          else candidate_number::text
        end;

        exit when not exists (
          select 1 from public.employees employee
          where employee.company_id = new.company_id
            and lower(btrim(employee.employee_number)) = lower(candidate)
            and (tg_op = 'INSERT' or employee.id <> new.id)
        );
        candidate_number := candidate_number + 1;
      end loop;

      update public.employee_number_settings
      set next_number = candidate_number + 1, updated_at = now()
      where company_id = new.company_id;
      new.employee_number := candidate;
    end if;
  end if;

  if settings_row.require_employee_number and new.employee_number is null then
    raise exception 'Employee number is required for this workspace' using errcode = '23502';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."prepare_employee_number"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_employee_shift_overlap"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if new.status = 'cancelled' then
    return new;
  end if;

  -- Serialize writes that could conflict; separate employees/dates remain concurrent.
  perform pg_advisory_xact_lock(
    hashtextextended(new.company_id::text || ':' || new.employee_id::text || ':' || new.date::text, 0)
  );

  if exists (
    select 1
    from public.shifts existing
    where existing.company_id = new.company_id
      and existing.employee_id = new.employee_id
      and existing.date = new.date
      and existing.status <> 'cancelled'
      and existing.id is distinct from new.id
      and new.start_time < existing.end_time
      and new.end_time > existing.start_time
      and (new.start_time <> existing.start_time or new.end_time <> existing.end_time)
  ) then
    raise exception 'Employee shift overlaps an existing shift'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."prevent_employee_shift_overlap"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_finalized_invoice_content_change"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if old.status = 'draft'
    and old.document_snapshot is null
    and old.issued_at is null then
    return new;
  end if;

  if new.status = 'draft' then
    raise exception 'An issued invoice cannot return to draft'
      using errcode = '55000';
  end if;

  -- Status and updated_at are the only mutable invoice columns after issuance.
  -- Comparing row JSON also protects future content columns without a backfill.
  if (to_jsonb(new) - array['status', 'updated_at'])
    is distinct from (to_jsonb(old) - array['status', 'updated_at']) then
    raise exception 'Issued invoice content is immutable'
      using errcode = '55000';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."prevent_finalized_invoice_content_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_finalized_invoice_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if old.status <> 'draft'
    or old.document_snapshot is not null
    or old.issued_at is not null then
    raise exception 'An issued invoice cannot be deleted'
      using errcode = '55000';
  end if;
  return old;
end;
$$;


ALTER FUNCTION "public"."prevent_finalized_invoice_delete"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_finalized_invoice_item_change"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  parent_invoice_id uuid;
  parent_status text;
  parent_snapshot jsonb;
  parent_issued_at timestamptz;
begin
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception 'An invoice line cannot be moved to another invoice'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then
    parent_invoice_id := old.invoice_id;
  else
    parent_invoice_id := new.invoice_id;
  end if;

  select i.status, i.document_snapshot, i.issued_at
    into parent_status, parent_snapshot, parent_issued_at
  from public.invoices i
  where i.id = parent_invoice_id
  for update;

  -- A missing parent is only expected for a cascading delete of a draft invoice.
  if not found then
    if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
    raise exception 'Invoice for line item was not found'
      using errcode = '23503';
  end if;

  if parent_status <> 'draft'
    or parent_snapshot is not null
    or parent_issued_at is not null then
    raise exception 'Issued invoice line items are immutable'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."prevent_finalized_invoice_item_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_invoice_document_snapshot_change"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' and new.document_snapshot is null then
      raise exception 'A non-draft invoice requires a document snapshot'
        using errcode = '23514';
    end if;
    if new.status = 'draft' and new.document_snapshot is not null then
      raise exception 'Draft invoices must not have a finalized document snapshot'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if old.document_snapshot is null
    and new.document_snapshot is not null
    and (old.status <> 'draft' or new.status = 'draft') then
    raise exception 'A historical invoice snapshot can only be captured when leaving draft'
      using errcode = '55000';
  end if;

  if old.status = 'draft'
    and new.status <> 'draft'
    and new.document_snapshot is null then
    raise exception 'A non-draft invoice requires a document snapshot'
      using errcode = '23514';
  end if;

  if old.document_snapshot is not null
    and new.document_snapshot is distinct from old.document_snapshot then
    raise exception 'Finalized invoice document snapshot is immutable'
      using errcode = '55000';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."prevent_invoice_document_snapshot_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_leonety_user_activity"("p_user_id" "uuid") RETURNS timestamp with time zone
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  recorded_at timestamptz := clock_timestamp();
  result_at timestamptz;
begin
  insert into public.user_activity (user_id, last_activity_at)
  values (p_user_id, recorded_at)
  on conflict (user_id) do update
    set last_activity_at = excluded.last_activity_at
    where public.user_activity.last_activity_at <= recorded_at - interval '5 minutes'
  returning last_activity_at into result_at;

  return result_at;
end;
$$;


ALTER FUNCTION "public"."record_leonety_user_activity"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_paid_invoice_income"("p_invoice_id" "uuid", "p_title" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  invoice_row public.invoices%rowtype;
  paid_total numeric;
  payment_method_value text;
  income_id uuid;
  legacy_income_count integer;
begin
  select *
  into invoice_row
  from public.invoices
  where id = p_invoice_id;

  if not found then
    raise exception 'Invoice not found or access denied' using errcode = '42501';
  end if;

  if invoice_row.status <> 'paid' then
    raise exception 'Invoice is not marked paid' using errcode = '23514';
  end if;

  select
    coalesce(sum(amount), 0),
    case when count(distinct method) = 1 then min(method) else null end
  into paid_total, payment_method_value
  from public.invoice_payments
  where invoice_id = invoice_row.id
    and company_id = invoice_row.company_id;

  if round(paid_total, 2) <> round(invoice_row.total, 2) then
    raise exception 'Payment allocations do not equal the invoice total' using errcode = '23514';
  end if;

  select count(*), (array_agg(id order by id))[1]
  into legacy_income_count, income_id
  from public.incomes
  where company_id = invoice_row.company_id
    and invoice_id is null
    and category = 'Invoice Payment'
    and description = 'Invoice ' || invoice_row.invoice_number || ' paid'
    and round(amount, 2) = round(invoice_row.total, 2)
    and currency = invoice_row.currency;

  if legacy_income_count = 1 then
    update public.incomes
    set
      invoice_id = invoice_row.id,
      client_id = invoice_row.client_id,
      reference = invoice_row.invoice_number,
      payment_method = payment_method_value
    where id = income_id;
  end if;

  insert into public.incomes (
    company_id,
    user_id,
    title,
    description,
    category,
    amount,
    currency,
    date,
    client_id,
    invoice_id,
    reference,
    payment_method
  ) values (
    invoice_row.company_id,
    auth.uid(),
    coalesce(nullif(btrim(p_title), ''), invoice_row.invoice_number),
    'Invoice ' || invoice_row.invoice_number || ' paid',
    'Invoice Payment',
    invoice_row.total,
    invoice_row.currency,
    invoice_row.issue_date,
    invoice_row.client_id,
    invoice_row.id,
    invoice_row.invoice_number,
    payment_method_value
  )
  on conflict (company_id, invoice_id) where invoice_id is not null
  do update set
    amount = excluded.amount,
    currency = excluded.currency,
    date = excluded.date,
    client_id = excluded.client_id,
    reference = excluded.reference,
    payment_method = excluded.payment_method,
    description = excluded.description
  returning id into income_id;

  return income_id;
end
$$;


ALTER FUNCTION "public"."record_paid_invoice_income"("p_invoice_id" "uuid", "p_title" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_movements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "product_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "quantity" numeric(14,3) NOT NULL,
    "reason" "text" NOT NULL,
    "reference" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "unit_purchase_cost" numeric(12,2),
    "selling_price" numeric(12,2),
    "previous_quantity" numeric(14,3),
    "resulting_quantity" numeric(14,3),
    "linked_expense_id" "uuid",
    "source" "text",
    "created_by" "uuid",
    CONSTRAINT "stock_movements_quantity_check" CHECK (("quantity" >= (0)::numeric)),
    CONSTRAINT "stock_movements_selling_price_check" CHECK ((("selling_price" IS NULL) OR ("selling_price" >= (0)::numeric))),
    CONSTRAINT "stock_movements_type_check" CHECK (("type" = ANY (ARRAY['stock_in'::"text", 'stock_out'::"text", 'adjustment'::"text", 'return'::"text"]))),
    CONSTRAINT "stock_movements_unit_purchase_cost_check" CHECK ((("unit_purchase_cost" IS NULL) OR ("unit_purchase_cost" >= (0)::numeric)))
);


ALTER TABLE "public"."stock_movements" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_stock_movement"("p_company_id" "uuid", "p_product_id" "uuid", "p_type" "text", "p_quantity" numeric, "p_reason" "text", "p_reference" "text" DEFAULT NULL::"text", "p_notes" "text" DEFAULT NULL::"text") RETURNS "public"."stock_movements"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  current_quantity numeric;
  quantity_change numeric;
  movement_row public.stock_movements%rowtype;
begin
  if p_type not in ('stock_in', 'stock_out', 'adjustment', 'return') then
    raise exception 'Invalid stock movement type' using errcode = 'P0001';
  end if;

  if p_quantity is null or (p_type <> 'adjustment' and p_quantity <= 0) or (p_type = 'adjustment' and p_quantity < 0) then
    raise exception 'Quantity must be valid for the movement type' using errcode = 'P0001';
  end if;

  if nullif(btrim(p_reason), '') is null then
    raise exception 'Reason is required' using errcode = 'P0001';
  end if;

  if not exists (
    select 1
    from public.companies c
    where c.id = p_company_id and c.owner_id = auth.uid()
  ) then
    raise exception 'Workspace access denied' using errcode = 'P0001';
  end if;

  select current_stock
  into current_quantity
  from public.products
  where id = p_product_id and company_id = p_company_id
  for update;

  if not found then
    raise exception 'Product not found' using errcode = 'P0001';
  end if;

  quantity_change := case
    when p_type in ('stock_in', 'return') then p_quantity
    when p_type = 'stock_out' then -p_quantity
    when p_type = 'adjustment' then p_quantity - current_quantity
  end;

  if current_quantity + quantity_change < 0 then
    raise exception 'Insufficient stock' using errcode = 'P0001';
  end if;

  update public.products
  set
    current_stock = current_quantity + quantity_change,
    updated_at = now()
  where id = p_product_id and company_id = p_company_id;

  insert into public.stock_movements (
    company_id,
    product_id,
    type,
    quantity,
    reason,
    reference,
    notes,
    previous_quantity,
    resulting_quantity,
    created_by
  )
  values (
    p_company_id,
    p_product_id,
    p_type,
    p_quantity,
    btrim(p_reason),
    nullif(btrim(p_reference), ''),
    nullif(btrim(p_notes), ''),
    current_quantity,
    current_quantity + quantity_change,
    auth.uid()
  )
  returning * into movement_row;

  return movement_row;
end;
$$;


ALTER FUNCTION "public"."record_stock_movement"("p_company_id" "uuid", "p_product_id" "uuid", "p_type" "text", "p_quantity" numeric, "p_reason" "text", "p_reference" "text", "p_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reject_issued_invoice_artifact_mutation"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'Issued invoice artifacts are immutable';
end;
$$;


ALTER FUNCTION "public"."reject_issued_invoice_artifact_mutation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resume_active_timer"("p_timer_id" "uuid") RETURNS "public"."active_timers"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  timer_row public.active_timers%rowtype;
begin
  update public.active_timers
  set
    started_at = now(),
    original_started_at = coalesce(original_started_at, started_at),
    paused_at = null
  where id = p_timer_id
    and paused_at is not null
    and exists (
      select 1
      from public.companies c
      where c.id = active_timers.company_id
        and c.owner_id = auth.uid()
    )
  returning *
  into timer_row;

  if not found then
    raise exception 'Paused timer not found or access denied'
      using errcode = 'P0001';
  end if;

  return timer_row;
end;
$$;


ALTER FUNCTION "public"."resume_active_timer"("p_timer_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_contract_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  if new.status = 'archived' and old.status is distinct from 'archived' then
    new.archived_at = now();
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."set_contract_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_mailbox_connection_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  new.provider_account_email := lower(btrim(new.provider_account_email));
  new.updated_at := now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_mailbox_connection_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_workspace_addon_activation_audit"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."set_workspace_addon_activation_audit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_workspace_addon_activation_with_limit_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_company_id" "uuid", "p_addon_id" "text", "p_enabled" boolean, "p_activation_limit" integer, "p_registered_addon_ids" "text"[], "p_standard_addon_ids" "text"[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."set_workspace_addon_activation_with_limit_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_company_id" "uuid", "p_addon_id" "text", "p_enabled" boolean, "p_activation_limit" integer, "p_registered_addon_ids" "text"[], "p_standard_addon_ids" "text"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."set_workspace_addon_activation_with_limit_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_company_id" "uuid", "p_addon_id" "text", "p_enabled" boolean, "p_activation_limit" integer, "p_registered_addon_ids" "text"[], "p_standard_addon_ids" "text"[]) IS 'Atomically applies an account-wide standard-addon activation limit; callable only by the authenticated application server service role.';



CREATE OR REPLACE FUNCTION "public"."set_workspace_addon_entitlement_selection_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_standard_addon_ids" "text"[], "p_selected" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
$$;


ALTER FUNCTION "public"."set_workspace_addon_entitlement_selection_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_standard_addon_ids" "text"[], "p_selected" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."start_active_timer"("company_uuid" "uuid", "timer_description" "text" DEFAULT 'Timed session'::"text", "timer_started_at" timestamp with time zone DEFAULT "now"()) RETURNS "public"."active_timers"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  created_timer public.active_timers%rowtype;
begin
  if not exists (
    select 1
    from public.companies c
    where c.id = company_uuid
      and c.owner_id = auth.uid()
  ) then
    raise exception 'Company not found or access denied'
      using errcode = '42501';
  end if;

  insert into public.active_timers (
    company_id,
    description,
    started_at
  )
  values (
    company_uuid,
    coalesce(nullif(trim(timer_description), ''), 'Timed session'),
    coalesce(timer_started_at, now())
  )
  returning *
  into created_timer;

  return created_timer;
end;
$$;


ALTER FUNCTION "public"."start_active_timer"("company_uuid" "uuid", "timer_description" "text", "timer_started_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."stop_active_timer"("p_timer_id" "uuid") RETURNS "public"."time_entries"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  active_timer_row public.active_timers%rowtype;
  inserted_entry public.time_entries%rowtype;
  total_seconds integer;
  started_at_for_history timestamptz;
begin
  select *
  into active_timer_row
  from public.active_timers
  where id = p_timer_id
    and exists (
      select 1
      from public.companies c
      where c.id = active_timers.company_id
        and c.owner_id = auth.uid()
    );

  if not found then
    raise exception 'Active timer not found or access denied'
      using errcode = 'P0001';
  end if;

  started_at_for_history := coalesce(active_timer_row.original_started_at, active_timer_row.started_at);

  total_seconds := active_timer_row.accumulated_seconds +
    case
      when active_timer_row.paused_at is null
        then greatest(0, floor(extract(epoch from (now() - active_timer_row.started_at)))::integer)
      else 0
    end;

  insert into public.time_entries (
    user_id,
    company_id,
    description,
    hours,
    date,
    timer_started_at,
    timer_completed_at
  )
  values (
    auth.uid(),
    active_timer_row.company_id,
    active_timer_row.description,
    round((total_seconds / 3600.0)::numeric, 2),
    (started_at_for_history at time zone 'utc')::date,
    started_at_for_history,
    now()
  )
  returning *
  into inserted_entry;

  delete from public.active_timers
  where id = active_timer_row.id;

  return inserted_entry;
end;
$$;


ALTER FUNCTION "public"."stop_active_timer"("p_timer_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_accounts" (
    "user_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."admin_accounts" OWNER TO "postgres";


COMMENT ON TABLE "public"."admin_accounts" IS 'Server-only allowlist for Leonety platform administrators; browser roles have no direct privileges.';



CREATE TABLE IF NOT EXISTS "public"."admin_audit_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "admin_user_id" "uuid" NOT NULL,
    "target_user_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."admin_audit_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_chats" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "company_id" "uuid",
    "title" "text" DEFAULT 'New chat'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."ai_chats" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "chat_id" "uuid" NOT NULL,
    "role" "text" NOT NULL,
    "content" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ai_messages_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'assistant'::"text"])))
);


ALTER TABLE "public"."ai_messages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."app_access" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "tier" "text" DEFAULT 'free'::"text" NOT NULL,
    "manual_override" boolean DEFAULT false NOT NULL,
    "override_note" "text",
    "active" boolean DEFAULT true NOT NULL,
    "expires_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "app_access_tier_check" CHECK (("tier" = ANY (ARRAY['free'::"text", 'starter'::"text", 'pro'::"text", 'business'::"text"])))
);


ALTER TABLE "public"."app_access" OWNER TO "postgres";


COMMENT ON TABLE "public"."app_access" IS 'Leonety workspace access state. Source of truth for app access. Manual overrides must not be overwritten by billing fallback.';



COMMENT ON COLUMN "public"."app_access"."tier" IS 'Access tier: free, starter, pro, business. Free can be stored for explicit inactive/default access, but fallback free must not overwrite paid/manual tiers.';



COMMENT ON COLUMN "public"."app_access"."manual_override" IS 'True when an admin explicitly granted access. Billing sync must preserve this row.';



CREATE TABLE IF NOT EXISTS "public"."billing_customers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "provider_customer_id" "text" NOT NULL,
    "email" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "billing_customers_provider_check" CHECK (("provider" = ANY (ARRAY['stripe'::"text", 'paddle'::"text"])))
);


ALTER TABLE "public"."billing_customers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."billing_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "provider" "text" NOT NULL,
    "provider_event_id" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "processed_at" timestamp with time zone,
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "processing_error" "text",
    CONSTRAINT "billing_events_provider_check" CHECK (("provider" = ANY (ARRAY['stripe'::"text", 'paddle'::"text"])))
);


ALTER TABLE "public"."billing_events" OWNER TO "postgres";


COMMENT ON TABLE "public"."billing_events" IS 'Webhook idempotency table. Stores provider event id and processing metadata, not secrets.';



CREATE TABLE IF NOT EXISTS "public"."billing_payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "provider_payment_id" "text" NOT NULL,
    "amount" integer NOT NULL,
    "currency" "text" NOT NULL,
    "status" "text" NOT NULL,
    "paid_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "billing_payments_provider_check" CHECK (("provider" = ANY (ARRAY['stripe'::"text", 'paddle'::"text"]))),
    CONSTRAINT "billing_payments_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'paid'::"text", 'failed'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."billing_payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."billing_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "billing_customer_id" "uuid",
    "provider" "text" NOT NULL,
    "provider_subscription_id" "text" NOT NULL,
    "plan" "text" DEFAULT 'pro'::"text" NOT NULL,
    "status" "text" NOT NULL,
    "current_period_start" timestamp with time zone,
    "current_period_end" timestamp with time zone,
    "cancel_at_period_end" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "provider_price_id" "text",
    "provider_event_at" timestamp with time zone,
    CONSTRAINT "billing_subscriptions_plan_check" CHECK (("plan" = ANY (ARRAY['starter'::"text", 'pro'::"text", 'business'::"text"]))),
    CONSTRAINT "billing_subscriptions_provider_check" CHECK (("provider" = ANY (ARRAY['stripe'::"text", 'paddle'::"text"]))),
    CONSTRAINT "billing_subscriptions_status_check" CHECK (("status" = ANY (ARRAY['trialing'::"text", 'active'::"text", 'past_due'::"text", 'paused'::"text", 'cancelled'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."billing_subscriptions" OWNER TO "postgres";


COMMENT ON TABLE "public"."billing_subscriptions" IS 'Normalized provider subscription state. No card data or provider secrets are stored here.';



COMMENT ON COLUMN "public"."billing_subscriptions"."provider_price_id" IS 'Provider price identifier, for example Stripe price id or Paddle price id. Product/pricing display remains application/provider configuration, not card data.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_entries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "register_id" "uuid" NOT NULL,
    "entry_kind" "text" NOT NULL,
    "entry_date" "date" NOT NULL,
    "amount_minor" bigint NOT NULL,
    "description" "text" NOT NULL,
    "receipt_reference" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    "opening_confirmed" boolean DEFAULT false NOT NULL,
    "reverses_entry_id" "uuid",
    "correction_reason" "text",
    "receipt_number" "text",
    "transfer_id" "uuid",
    CONSTRAINT "cash_book_entries_amount_minor_check" CHECK (("amount_minor" >= 0)),
    CONSTRAINT "cash_book_entries_amount_minor_limit_20261130_check" CHECK (("amount_minor" <= '9007199254740991'::bigint)),
    CONSTRAINT "cash_book_entries_correction_reason_limit_20261130_check" CHECK ((("correction_reason" IS NULL) OR ("length"("btrim"("correction_reason")) <= 2000))),
    CONSTRAINT "cash_book_entries_description_check" CHECK ((("length"("btrim"("description")) >= 1) AND ("length"("btrim"("description")) <= 2000))),
    CONSTRAINT "cash_book_entries_entry_kind_check" CHECK (("entry_kind" = ANY (ARRAY['opening'::"text", 'income'::"text", 'expense'::"text", 'reversal'::"text"]))),
    CONSTRAINT "cash_book_entries_idempotency_key_check" CHECK ((("length"("btrim"("idempotency_key")) >= 1) AND ("length"("btrim"("idempotency_key")) <= 200))),
    CONSTRAINT "cash_book_entries_kind_fields_check" CHECK (((("entry_kind" = 'opening'::"text") AND "opening_confirmed" AND ("reverses_entry_id" IS NULL) AND ("correction_reason" IS NULL)) OR (("entry_kind" = ANY (ARRAY['income'::"text", 'expense'::"text"])) AND ("amount_minor" > 0) AND (NOT "opening_confirmed") AND ("reverses_entry_id" IS NULL) AND ("correction_reason" IS NULL)) OR (("entry_kind" = 'reversal'::"text") AND ("amount_minor" > 0) AND (NOT "opening_confirmed") AND ("reverses_entry_id" IS NOT NULL) AND ("correction_reason" IS NOT NULL) AND ("length"("btrim"("correction_reason")) > 0)))),
    CONSTRAINT "cash_book_entries_receipt_number_check" CHECK ((("receipt_number" IS NULL) OR (("length"("btrim"("receipt_number")) >= 1) AND ("length"("btrim"("receipt_number")) <= 120)))),
    CONSTRAINT "cash_book_entries_receipt_reference_check" CHECK ((("receipt_reference" IS NULL) OR ("length"("receipt_reference") <= 500))),
    CONSTRAINT "cash_book_entries_transfer_shape" CHECK ((("transfer_id" IS NULL) OR ("entry_kind" = ANY (ARRAY['income'::"text", 'expense'::"text"]))))
);


ALTER TABLE "public"."cash_book_entries" OWNER TO "postgres";


COMMENT ON COLUMN "public"."cash_book_entries"."receipt_number" IS 'Optional separately recorded receipt number; the ledger posting remains immutable.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_period_closures" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "register_id" "uuid" NOT NULL,
    "period_type" "text" NOT NULL,
    "period_start" "date" NOT NULL,
    "period_end" "date" NOT NULL,
    "opening_balance_minor" bigint NOT NULL,
    "income_total_minor" numeric NOT NULL,
    "expense_total_minor" numeric NOT NULL,
    "closing_balance_minor" bigint NOT NULL,
    "reconciliation_id" "uuid",
    "reconciliation_status" "text" NOT NULL,
    "closed_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "closed_by" "uuid" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    "transfer_in_total_minor" numeric DEFAULT 0 NOT NULL,
    "transfer_out_total_minor" numeric DEFAULT 0 NOT NULL,
    CONSTRAINT "cash_book_period_closures_balance_equation" CHECK ((("closing_balance_minor")::numeric = ((((("opening_balance_minor")::numeric + "income_total_minor") - "expense_total_minor") + "transfer_in_total_minor") - "transfer_out_total_minor"))),
    CONSTRAINT "cash_book_period_closures_closing_balance_minor_check" CHECK ((("closing_balance_minor" >= 0) AND ("closing_balance_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_period_closures_idempotency_key_check" CHECK ((("length"("btrim"("idempotency_key")) >= 1) AND ("length"("btrim"("idempotency_key")) <= 180))),
    CONSTRAINT "cash_book_period_closures_opening_balance_minor_check" CHECK ((("opening_balance_minor" >= 0) AND ("opening_balance_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_period_closures_period_shape" CHECK (((("period_type" = 'daily'::"text") AND ("period_start" = "period_end")) OR (("period_type" = 'monthly'::"text") AND ("period_start" = ("date_trunc"('month'::"text", ("period_start")::timestamp with time zone))::"date") AND ("period_end" = ((("date_trunc"('month'::"text", ("period_start")::timestamp with time zone) + '1 mon'::interval) - '1 day'::interval))::"date")))),
    CONSTRAINT "cash_book_period_closures_period_type_check" CHECK (("period_type" = ANY (ARRAY['daily'::"text", 'monthly'::"text"]))),
    CONSTRAINT "cash_book_period_closures_reconciliation_shape" CHECK (((("reconciliation_id" IS NULL) AND ("reconciliation_status" = 'not_reconciled'::"text")) OR (("reconciliation_id" IS NOT NULL) AND ("reconciliation_status" = ANY (ARRAY['matched'::"text", 'discrepancy'::"text"]))))),
    CONSTRAINT "cash_book_period_closures_reconciliation_status_check" CHECK (("reconciliation_status" = ANY (ARRAY['not_reconciled'::"text", 'matched'::"text", 'discrepancy'::"text"]))),
    CONSTRAINT "cash_book_period_closures_totals_are_minor_units" CHECK ((("income_total_minor" = "trunc"("income_total_minor")) AND ("expense_total_minor" = "trunc"("expense_total_minor")) AND ("transfer_in_total_minor" = "trunc"("transfer_in_total_minor")) AND ("transfer_out_total_minor" = "trunc"("transfer_out_total_minor"))))
);


ALTER TABLE "public"."cash_book_period_closures" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_period_closures" IS 'Immutable daily/monthly closing snapshots with optional cash-count status.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_receipt_attachments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "register_id" "uuid" NOT NULL,
    "entry_id" "uuid" NOT NULL,
    "storage_path" "text" NOT NULL,
    "original_filename" "text" NOT NULL,
    "content_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "uploaded_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "uploaded_by" "uuid" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    CONSTRAINT "cash_book_receipt_attachments_content_type_check" CHECK (("content_type" = ANY (ARRAY['application/pdf'::"text", 'image/jpeg'::"text", 'image/png'::"text", 'image/webp'::"text"]))),
    CONSTRAINT "cash_book_receipt_attachments_idempotency_key_check" CHECK ((("length"("btrim"("idempotency_key")) >= 1) AND ("length"("btrim"("idempotency_key")) <= 180))),
    CONSTRAINT "cash_book_receipt_attachments_original_filename_check" CHECK ((("length"("btrim"("original_filename")) >= 1) AND ("length"("btrim"("original_filename")) <= 255))),
    CONSTRAINT "cash_book_receipt_attachments_path_scope" CHECK ((("storage_path" ~~ (("company_id")::"text" || '/%'::"text")) AND (POSITION(((((('/cash-book/'::"text" || ("register_id")::"text") || '/'::"text") || ("entry_id")::"text") || '/'::"text")) IN ("storage_path")) > 0))),
    CONSTRAINT "cash_book_receipt_attachments_size_bytes_check" CHECK ((("size_bytes" >= 1) AND ("size_bytes" <= 10485760)))
);


ALTER TABLE "public"."cash_book_receipt_attachments" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_receipt_attachments" IS 'Private immutable receipt metadata for Kassenbuch entries. Storage objects are served only through authorized server routes.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_receipt_details" (
    "receipt_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "register_id" "uuid" NOT NULL,
    "entry_id" "uuid" NOT NULL,
    "receipt_date" "date" NOT NULL,
    "external_receipt_number" "text",
    "receipt_description" "text" NOT NULL,
    "supersedes_receipt_id" "uuid",
    "change_reason" "text",
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    CONSTRAINT "cash_book_receipt_details_external_number_length" CHECK ((("external_receipt_number" IS NULL) OR (("length"("btrim"("external_receipt_number")) >= 1) AND ("length"("btrim"("external_receipt_number")) <= 120)))),
    CONSTRAINT "cash_book_receipt_details_receipt_description_check" CHECK ((("length"("btrim"("receipt_description")) >= 1) AND ("length"("btrim"("receipt_description")) <= 1000))),
    CONSTRAINT "cash_book_receipt_details_supersedes_shape" CHECK (((("supersedes_receipt_id" IS NULL) AND ("change_reason" IS NULL)) OR (("supersedes_receipt_id" IS NOT NULL) AND (("length"("btrim"(COALESCE("change_reason", ''::"text"))) >= 1) AND ("length"("btrim"(COALESCE("change_reason", ''::"text"))) <= 1000)))))
);


ALTER TABLE "public"."cash_book_receipt_details" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_receipt_details" IS 'Immutable date and descriptive metadata for a private cash-book receipt attachment, including explicit external document number and superseding history.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_reconciliation_adjustments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "register_id" "uuid" NOT NULL,
    "reconciliation_id" "uuid" NOT NULL,
    "ledger_entry_id" "uuid" NOT NULL,
    "adjustment_date" "date" NOT NULL,
    "entry_kind" "text" NOT NULL,
    "amount_minor" bigint NOT NULL,
    "description" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    CONSTRAINT "cash_book_reconciliation_adjustments_amount_minor_check" CHECK ((("amount_minor" >= 1) AND ("amount_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_reconciliation_adjustments_description_check" CHECK ((("length"("btrim"("description")) >= 1) AND ("length"("btrim"("description")) <= 2000))),
    CONSTRAINT "cash_book_reconciliation_adjustments_entry_kind_check" CHECK (("entry_kind" = ANY (ARRAY['income'::"text", 'expense'::"text"]))),
    CONSTRAINT "cash_book_reconciliation_adjustments_idempotency_key_check" CHECK ((("length"("btrim"("idempotency_key")) >= 1) AND ("length"("btrim"("idempotency_key")) <= 180))),
    CONSTRAINT "cash_book_reconciliation_adjustments_reason_check" CHECK ((("length"("btrim"("reason")) >= 1) AND ("length"("btrim"("reason")) <= 2000)))
);


ALTER TABLE "public"."cash_book_reconciliation_adjustments" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_reconciliation_adjustments" IS 'Immutable authorized ledger adjustments explicitly linked to a prior physical cash count.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_reconciliations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "register_id" "uuid" NOT NULL,
    "count_date" "date" NOT NULL,
    "counted_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "expected_balance_minor" bigint NOT NULL,
    "counted_balance_minor" bigint NOT NULL,
    "discrepancy_minor" bigint NOT NULL,
    "notes" "text",
    "discrepancy_reason" "text",
    "created_by" "uuid" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    "denomination_snapshot" "jsonb",
    CONSTRAINT "cash_book_reconciliations_counted_balance_minor_check" CHECK ((("counted_balance_minor" >= 0) AND ("counted_balance_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_reconciliations_denomination_snapshot_shape" CHECK ((("denomination_snapshot" IS NULL) OR
CASE
    WHEN (("jsonb_typeof"("denomination_snapshot") = 'object'::"text") AND (("denomination_snapshot" - ARRAY['currency'::"text", 'denominations'::"text"]) = '{}'::"jsonb") AND (("denomination_snapshot" ->> 'currency'::"text") = 'EUR'::"text") AND ("jsonb_typeof"(("denomination_snapshot" -> 'denominations'::"text")) = 'array'::"text")) THEN ("jsonb_array_length"(("denomination_snapshot" -> 'denominations'::"text")) = 15)
    ELSE false
END)),
    CONSTRAINT "cash_book_reconciliations_difference_check" CHECK (("discrepancy_minor" = ("counted_balance_minor" - "expected_balance_minor"))),
    CONSTRAINT "cash_book_reconciliations_discrepancy_minor_check" CHECK ((("discrepancy_minor" >= '-9007199254740991'::bigint) AND ("discrepancy_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_reconciliations_discrepancy_reason_check" CHECK ((("discrepancy_reason" IS NULL) OR ("length"("btrim"("discrepancy_reason")) <= 2000))),
    CONSTRAINT "cash_book_reconciliations_expected_balance_minor_check" CHECK ((("expected_balance_minor" >= 0) AND ("expected_balance_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_reconciliations_idempotency_key_check" CHECK ((("length"("btrim"("idempotency_key")) >= 1) AND ("length"("btrim"("idempotency_key")) <= 180))),
    CONSTRAINT "cash_book_reconciliations_notes_check" CHECK ((("notes" IS NULL) OR ("length"("btrim"("notes")) <= 2000))),
    CONSTRAINT "cash_book_reconciliations_reason_check" CHECK ((("discrepancy_minor" = 0) OR (("length"("btrim"(COALESCE("discrepancy_reason", ''::"text"))) >= 1) AND ("length"("btrim"(COALESCE("discrepancy_reason", ''::"text"))) <= 2000))))
);


ALTER TABLE "public"."cash_book_reconciliations" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_reconciliations" IS 'Immutable physical cash counts; discrepancies never adjust the ledger.';



COMMENT ON COLUMN "public"."cash_book_reconciliations"."denomination_snapshot" IS 'Immutable canonical physical cash denomination snapshot; null denotes a manually entered total.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_registers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "currency" "text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "description" "text" DEFAULT ''::"text" NOT NULL,
    "closed_through_date" "date",
    "period_closed_at" timestamp with time zone,
    "period_closed_by" "uuid",
    "period_close_key" "text",
    CONSTRAINT "cash_book_registers_currency_check" CHECK (("currency" ~ '^[A-Z]{3}$'::"text")),
    CONSTRAINT "cash_book_registers_description_check" CHECK (("length"("btrim"("description")) <= 2000)),
    CONSTRAINT "cash_book_registers_name_check" CHECK ((("length"("btrim"("name")) >= 1) AND ("length"("btrim"("name")) <= 120))),
    CONSTRAINT "cash_book_registers_period_closure_shape" CHECK (((("closed_through_date" IS NULL) AND ("period_closed_at" IS NULL) AND ("period_closed_by" IS NULL) AND ("period_close_key" IS NULL)) OR (("closed_through_date" IS NOT NULL) AND ("period_closed_at" IS NOT NULL) AND ("period_closed_by" IS NOT NULL) AND ("period_close_key" IS NOT NULL) AND (("length"("btrim"("period_close_key")) >= 1) AND ("length"("btrim"("period_close_key")) <= 180)))))
);


ALTER TABLE "public"."cash_book_registers" OWNER TO "postgres";


COMMENT ON COLUMN "public"."cash_book_registers"."description" IS 'Optional register description. Opening date and opening balance remain represented by the immutable confirmed opening ledger entry.';



COMMENT ON COLUMN "public"."cash_book_registers"."closed_through_date" IS 'Monotonic period-close boundary; entries dated on or before it are rejected.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_settings" (
    "company_id" "uuid" NOT NULL,
    "default_register_id" "uuid",
    "default_reporting_period" "text" DEFAULT 'current_month'::"text" NOT NULL,
    "receipt_number_prefix" "text" DEFAULT 'KB'::"text" NOT NULL,
    "receipt_number_width" smallint DEFAULT 6 NOT NULL,
    "print_density" "text" DEFAULT 'standard'::"text" NOT NULL,
    "csv_format" "text" DEFAULT 'standard'::"text" NOT NULL,
    "reconciliation_input" "text" DEFAULT 'manual'::"text" NOT NULL,
    "fiscal_year_start_month" smallint DEFAULT 1 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "updated_by" "uuid" NOT NULL,
    CONSTRAINT "cash_book_settings_csv_format_check" CHECK (("csv_format" = ANY (ARRAY['standard'::"text", 'german'::"text"]))),
    CONSTRAINT "cash_book_settings_default_reporting_period_check" CHECK (("default_reporting_period" = ANY (ARRAY['current_month'::"text", 'previous_month'::"text", 'current_year'::"text", 'all_dates'::"text"]))),
    CONSTRAINT "cash_book_settings_fiscal_year_start_month_check" CHECK ((("fiscal_year_start_month" >= 1) AND ("fiscal_year_start_month" <= 12))),
    CONSTRAINT "cash_book_settings_print_density_check" CHECK (("print_density" = ANY (ARRAY['standard'::"text", 'compact'::"text"]))),
    CONSTRAINT "cash_book_settings_receipt_number_prefix_check" CHECK (("receipt_number_prefix" ~ '^[A-Za-z0-9._-]{1,24}$'::"text")),
    CONSTRAINT "cash_book_settings_receipt_number_width_check" CHECK ((("receipt_number_width" >= 1) AND ("receipt_number_width" <= 12))),
    CONSTRAINT "cash_book_settings_reconciliation_input_check" CHECK (("reconciliation_input" = ANY (ARRAY['manual'::"text", 'denominations'::"text"])))
);


ALTER TABLE "public"."cash_book_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_settings" IS 'Kassenbuch DE preferences scoped to one workspace; settings cannot alter cash-ledger integrity rules.';



COMMENT ON COLUMN "public"."cash_book_settings"."receipt_number_prefix" IS 'Formatting hint for manually assigned future receipt numbers; this setting does not allocate or renumber receipts.';



CREATE TABLE IF NOT EXISTS "public"."cash_book_transfers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "source_register_id" "uuid" NOT NULL,
    "destination_register_id" "uuid" NOT NULL,
    "transfer_date" "date" NOT NULL,
    "amount_minor" bigint NOT NULL,
    "description" "text" NOT NULL,
    "receipt_reference" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    "outgoing_entry_id" "uuid" NOT NULL,
    "incoming_entry_id" "uuid" NOT NULL,
    "reversal_of_transfer_id" "uuid",
    "correction_reason" "text",
    CONSTRAINT "cash_book_transfers_amount_minor_check" CHECK ((("amount_minor" > 0) AND ("amount_minor" <= '9007199254740991'::bigint))),
    CONSTRAINT "cash_book_transfers_description_check" CHECK ((("length"("btrim"("description")) >= 1) AND ("length"("btrim"("description")) <= 2000))),
    CONSTRAINT "cash_book_transfers_distinct_entries" CHECK (("outgoing_entry_id" <> "incoming_entry_id")),
    CONSTRAINT "cash_book_transfers_distinct_registers" CHECK (("source_register_id" <> "destination_register_id")),
    CONSTRAINT "cash_book_transfers_idempotency_key_check" CHECK ((("length"("btrim"("idempotency_key")) >= 1) AND ("length"("btrim"("idempotency_key")) <= 180))),
    CONSTRAINT "cash_book_transfers_receipt_reference_check" CHECK ((("length"("btrim"("receipt_reference")) >= 1) AND ("length"("btrim"("receipt_reference")) <= 500))),
    CONSTRAINT "cash_book_transfers_reversal_shape" CHECK (((("reversal_of_transfer_id" IS NULL) AND ("correction_reason" IS NULL)) OR (("reversal_of_transfer_id" IS NOT NULL) AND (("length"("btrim"(COALESCE("correction_reason", ''::"text"))) >= 1) AND ("length"("btrim"(COALESCE("correction_reason", ''::"text"))) <= 2000)))))
);


ALTER TABLE "public"."cash_book_transfers" OWNER TO "postgres";


COMMENT ON TABLE "public"."cash_book_transfers" IS 'Append-only atomic same-currency transfers between cash registers in one workspace; never a business income or expense.';



CREATE TABLE IF NOT EXISTS "public"."clients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "email" "text",
    "phone" "text",
    "client_company" "text",
    "interested_in" "text",
    "notes" "text",
    "status" "text" DEFAULT 'lead'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "billing_address" "text",
    "street" "text",
    "house_number" "text",
    "postal_code" "text",
    "city" "text",
    "country" "text",
    "tax_number" "text",
    "source" "text",
    "external_id" "text",
    "first_contact_at" timestamp with time zone,
    "import_metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "last_activity_at" timestamp with time zone,
    "vat_id" "text",
    "electronic_endpoint_scheme_id" "text",
    "electronic_endpoint_id" "text",
    "buyer_reference" "text",
    CONSTRAINT "clients_status_check" CHECK (("status" = ANY (ARRAY['lead'::"text", 'interested'::"text", 'proposal_sent'::"text", 'client'::"text", 'inactive'::"text"])))
);


ALTER TABLE "public"."clients" OWNER TO "postgres";


COMMENT ON COLUMN "public"."clients"."vat_id" IS 'Customer VAT identification number, stored separately from tax_number.';



COMMENT ON COLUMN "public"."clients"."electronic_endpoint_scheme_id" IS 'Buyer electronic address scheme identifier supplied by the buyer.';



COMMENT ON COLUMN "public"."clients"."electronic_endpoint_id" IS 'Buyer electronic address identifier supplied by the buyer; never inferred from email.';



COMMENT ON COLUMN "public"."clients"."buyer_reference" IS 'Buyer-provided reference for profiles or recipients that require BT-10.';



CREATE TABLE IF NOT EXISTS "public"."companies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "type" "text" NOT NULL,
    "currency" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "legal_name" "text",
    "legal_representative" "text",
    "legal_street" "text",
    "legal_house_number" "text",
    "legal_postal_code" "text",
    "legal_city" "text",
    "legal_country_code" "text",
    "legal_email" "text",
    "legal_phone" "text",
    "vat_id" "text",
    "commercial_register" "text",
    "register_court" "text",
    "registration_number" "text",
    "professional_regulatory_info" "text",
    "additional_legal_text" "text",
    "legal_form" "text",
    "tax_number" "text",
    "account_holder" "text",
    "bank_name" "text",
    "iban" "text",
    "bic" "text",
    "payment_terms" "text",
    "electronic_endpoint_scheme_id" "text",
    "electronic_endpoint_id" "text",
    CONSTRAINT "companies_currency_check" CHECK ((("currency" IS NULL) OR ("currency" = ANY (ARRAY['EUR'::"text", 'GBP'::"text", 'CHF'::"text", 'DKK'::"text", 'NOK'::"text", 'SEK'::"text", 'PLN'::"text", 'CZK'::"text", 'HUF'::"text", 'RON'::"text", 'RUB'::"text", 'USD'::"text", 'CAD'::"text", 'AUD'::"text", 'JPY'::"text", 'TRY'::"text", 'AMD'::"text", 'GEL'::"text", 'AZN'::"text", 'UAH'::"text", 'KZT'::"text"])))),
    CONSTRAINT "companies_type_check" CHECK (("type" = ANY (ARRAY['personal'::"text", 'business'::"text"])))
);


ALTER TABLE "public"."companies" OWNER TO "postgres";


COMMENT ON COLUMN "public"."companies"."legal_form" IS 'Optional legal form for seller presentation; not inferred from the company name.';



COMMENT ON COLUMN "public"."companies"."tax_number" IS 'Seller Steuernummer, stored separately from vat_id.';



COMMENT ON COLUMN "public"."companies"."account_holder" IS 'Optional payee name shown with invoice bank details; not a credential.';



COMMENT ON COLUMN "public"."companies"."bank_name" IS 'Optional bank name shown on invoices; not a credential.';



COMMENT ON COLUMN "public"."companies"."iban" IS 'Optional seller IBAN for invoice payment instructions.';



COMMENT ON COLUMN "public"."companies"."bic" IS 'Optional seller BIC/SWIFT for invoice payment instructions.';



COMMENT ON COLUMN "public"."companies"."payment_terms" IS 'Optional workspace default payment-terms text for future invoices.';



COMMENT ON COLUMN "public"."companies"."electronic_endpoint_scheme_id" IS 'Seller electronic address scheme identifier for structured invoice profiles.';



COMMENT ON COLUMN "public"."companies"."electronic_endpoint_id" IS 'Seller electronic address identifier; distinct from a contact email.';



CREATE OR REPLACE VIEW "public"."company_effective_access" AS
 SELECT "company_id",
    "tier",
    "manual_override",
    "override_note",
    "active",
    "expires_at",
        CASE
            WHEN ("active" = false) THEN false
            WHEN (("expires_at" IS NOT NULL) AND ("expires_at" < "now"())) THEN false
            ELSE true
        END AS "is_effective"
   FROM "public"."app_access" "a";


ALTER VIEW "public"."company_effective_access" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contract_versions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "contract_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "version_kind" "text" NOT NULL,
    "title" "text" NOT NULL,
    "generated_document" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    CONSTRAINT "contract_versions_kind_check" CHECK (("version_kind" = ANY (ARRAY['draft'::"text", 'finalized'::"text", 'manual_version'::"text"])))
);


ALTER TABLE "public"."contract_versions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contracts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "client_id" "uuid",
    "reference" "text" NOT NULL,
    "template_type" "text" NOT NULL,
    "language" "text" NOT NULL,
    "title" "text" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "effective_date" "date",
    "party_a_snapshot" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "party_b_snapshot" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "terms_snapshot" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "generated_document" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finalized_at" timestamp with time zone,
    "archived_at" timestamp with time zone,
    CONSTRAINT "contracts_language_check" CHECK (("language" = ANY (ARRAY['en'::"text", 'de'::"text", 'ru'::"text", 'tr'::"text", 'uk'::"text", 'pl'::"text", 'fr'::"text"]))),
    CONSTRAINT "contracts_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'finalized'::"text", 'archived'::"text"]))),
    CONSTRAINT "contracts_template_type_check" CHECK (("template_type" = ANY (ARRAY['general_service'::"text", 'website_development'::"text", 'website_maintenance'::"text", 'nda'::"text", 'contractor'::"text", 'software_development'::"text", 'goods_sale'::"text", 'custom'::"text"])))
);


ALTER TABLE "public"."contracts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_document_requirements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "document_type" "text" NOT NULL,
    "name" "text" NOT NULL,
    "country_code" "text",
    "job_role" "text",
    "is_required" boolean DEFAULT false NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_document_requirements_country_check" CHECK ((("country_code" IS NULL) OR ("country_code" ~ '^[A-Z]{2}$'::"text")))
);


ALTER TABLE "public"."employee_document_requirements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_document_settings" (
    "employee_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "has_driving_licence" boolean,
    "updated_by" "uuid" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_document_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "requirement_id" "uuid",
    "document_type" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "storage_path" "text" NOT NULL,
    "original_filename" "text" NOT NULL,
    "mime_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "issue_date" "date",
    "expiration_date" "date",
    "document_reference" "text",
    "uploaded_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_documents_dates_check" CHECK ((("expiration_date" IS NULL) OR ("issue_date" IS NULL) OR ("expiration_date" >= "issue_date"))),
    CONSTRAINT "employee_documents_size_bytes_check" CHECK ((("size_bytes" > 0) AND ("size_bytes" <= 10485760)))
);


ALTER TABLE "public"."employee_documents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_number_settings" (
    "company_id" "uuid" NOT NULL,
    "require_employee_number" boolean DEFAULT false NOT NULL,
    "automatic_numbering" boolean DEFAULT false NOT NULL,
    "number_prefix" "text" DEFAULT ''::"text" NOT NULL,
    "next_number" bigint DEFAULT 1 NOT NULL,
    "minimum_digits" smallint DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_number_settings_minimum_digits_check" CHECK ((("minimum_digits" >= 1) AND ("minimum_digits" <= 12))),
    CONSTRAINT "employee_number_settings_next_number_check" CHECK (("next_number" >= 1)),
    CONSTRAINT "employee_number_settings_prefix_check" CHECK (("char_length"("number_prefix") <= 32))
);


ALTER TABLE "public"."employee_number_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."employee_number_settings" IS 'Workspace employee-number policy and monotonic atomic allocation counter.';



CREATE TABLE IF NOT EXISTS "public"."employee_weekly_schedules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "weekday" smallint NOT NULL,
    "is_working" boolean DEFAULT false NOT NULL,
    "start_time" time without time zone,
    "end_time" time without time zone,
    "break_minutes" integer DEFAULT 0 NOT NULL,
    "location_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_weekly_schedules_state_check" CHECK ((((NOT "is_working") AND ("start_time" IS NULL) AND ("end_time" IS NULL) AND ("break_minutes" = 0) AND ("location_id" IS NULL)) OR ("is_working" AND ("start_time" IS NOT NULL) AND ("end_time" IS NOT NULL) AND ("end_time" > "start_time") AND ("break_minutes" >= 0) AND (("break_minutes")::numeric < (EXTRACT(epoch FROM ("end_time" - "start_time")) / (60)::numeric))))),
    CONSTRAINT "employee_weekly_schedules_weekday_check" CHECK ((("weekday" >= 0) AND ("weekday" <= 6)))
);


ALTER TABLE "public"."employee_weekly_schedules" OWNER TO "postgres";


COMMENT ON TABLE "public"."employee_weekly_schedules" IS 'Reusable employee schedule templates only; rows do not create or modify shifts automatically.';



COMMENT ON COLUMN "public"."employee_weekly_schedules"."weekday" IS 'Day of week using JavaScript numbering: Sunday=0 through Saturday=6.';



CREATE TABLE IF NOT EXISTS "public"."employees" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "email" "text",
    "phone" "text",
    "job_title" "text" NOT NULL,
    "employment_type" "text" DEFAULT 'full_time'::"text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "first_name" "text",
    "last_name" "text",
    "tax_id" "text",
    "tax_class" "text",
    "social_security_number" "text",
    "nationality" "text",
    "street" "text",
    "house_number" "text",
    "postal_code" "text",
    "city" "text",
    "birth_date" "date",
    "birth_place" "text",
    "birth_country" "text",
    "health_insurance_provider" "text",
    "employment_start_date" "date",
    "is_permanent" boolean DEFAULT true NOT NULL,
    "fixed_term_end_date" "date",
    "minijob_flat_tax_2_percent" boolean DEFAULT false NOT NULL,
    "pension_insurance_exemption" boolean DEFAULT false NOT NULL,
    "hours_per_week" numeric(6,2),
    "compensation_type" "text",
    "hourly_wage" numeric(12,2),
    "fixed_salary" numeric(12,2),
    "compensation_currency" "text",
    "annual_vacation_days" numeric(5,2),
    "country_code" "text",
    "country_profile" "jsonb" DEFAULT '{"modules": {}, "version": 1}'::"jsonb" NOT NULL,
    "employee_number" "text",
    CONSTRAINT "employees_compensation_check" CHECK (((("compensation_type" IS NULL) AND ("hourly_wage" IS NULL) AND ("fixed_salary" IS NULL)) OR (("compensation_type" = 'hourly'::"text") AND ("hourly_wage" IS NOT NULL) AND ("hourly_wage" >= (0)::numeric) AND ("fixed_salary" IS NULL)) OR (("compensation_type" = 'fixed'::"text") AND ("fixed_salary" IS NOT NULL) AND ("fixed_salary" >= (0)::numeric) AND ("hourly_wage" IS NULL)))),
    CONSTRAINT "employees_country_code_check" CHECK ((("country_code" IS NULL) OR ("country_code" ~ '^[A-Z]{2}$'::"text"))),
    CONSTRAINT "employees_country_profile_object_check" CHECK ((("jsonb_typeof"("country_profile") = 'object'::"text") AND (("country_profile" ->> 'version'::"text") = '1'::"text") AND ("jsonb_typeof"(("country_profile" -> 'modules'::"text")) = 'object'::"text"))),
    CONSTRAINT "employees_employee_number_length_check" CHECK ((("employee_number" IS NULL) OR (("char_length"("btrim"("employee_number")) >= 1) AND ("char_length"("btrim"("employee_number")) <= 100)))),
    CONSTRAINT "employees_employment_term_check" CHECK ((("is_permanent" AND ("fixed_term_end_date" IS NULL)) OR ((NOT "is_permanent") AND ("fixed_term_end_date" IS NOT NULL)))),
    CONSTRAINT "employees_employment_type_check" CHECK (("employment_type" = ANY (ARRAY['full_time'::"text", 'part_time'::"text", 'minijob'::"text", 'freelance'::"text", 'contractor'::"text", 'other'::"text"]))),
    CONSTRAINT "employees_hours_vacation_check" CHECK (((("hours_per_week" IS NULL) OR ("hours_per_week" >= (0)::numeric)) AND (("annual_vacation_days" IS NULL) OR ("annual_vacation_days" >= (0)::numeric)))),
    CONSTRAINT "employees_minijob_options_check" CHECK ((("employment_type" = 'minijob'::"text") OR ((NOT "minijob_flat_tax_2_percent") AND (NOT "pension_insurance_exemption")))),
    CONSTRAINT "employees_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'inactive'::"text", 'on_leave'::"text"])))
);


ALTER TABLE "public"."employees" OWNER TO "postgres";


COMMENT ON COLUMN "public"."employees"."country_code" IS 'ISO 3166-1 alpha-2 country code controlling country-specific employee profile sections.';



COMMENT ON COLUMN "public"."employees"."country_profile" IS 'Versioned object with per-country modules reserved for validated optional attributes that do not justify universal columns.';



COMMENT ON COLUMN "public"."employees"."employee_number" IS 'Optional workspace-scoped employee number; uniqueness is case-insensitive.';



CREATE TABLE IF NOT EXISTS "public"."exchange_rates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "base_currency" "text" NOT NULL,
    "quote_currency" "text" NOT NULL,
    "rate" numeric(18,8) NOT NULL,
    "rate_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "source" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "exchange_rates_base_currency_check" CHECK (("base_currency" = ANY (ARRAY['EUR'::"text", 'GBP'::"text", 'CHF'::"text", 'DKK'::"text", 'NOK'::"text", 'SEK'::"text", 'PLN'::"text", 'CZK'::"text", 'HUF'::"text", 'RON'::"text", 'RUB'::"text", 'USD'::"text", 'CAD'::"text", 'AUD'::"text", 'JPY'::"text", 'TRY'::"text", 'AMD'::"text", 'GEL'::"text", 'AZN'::"text", 'UAH'::"text", 'KZT'::"text"]))),
    CONSTRAINT "exchange_rates_base_quote_different" CHECK (("base_currency" <> "quote_currency")),
    CONSTRAINT "exchange_rates_quote_currency_check" CHECK (("quote_currency" = ANY (ARRAY['EUR'::"text", 'GBP'::"text", 'CHF'::"text", 'DKK'::"text", 'NOK'::"text", 'SEK'::"text", 'PLN'::"text", 'CZK'::"text", 'HUF'::"text", 'RON'::"text", 'RUB'::"text", 'USD'::"text", 'CAD'::"text", 'AUD'::"text", 'JPY'::"text", 'TRY'::"text", 'AMD'::"text", 'GEL'::"text", 'AZN'::"text", 'UAH'::"text", 'KZT'::"text"]))),
    CONSTRAINT "exchange_rates_rate_check" CHECK (("rate" > (0)::numeric))
);


ALTER TABLE "public"."exchange_rates" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."expenses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "amount" numeric(10,2) NOT NULL,
    "description" "text",
    "category" "text",
    "date" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "title" "text",
    "reference" "text",
    "note" "text",
    "client_id" "uuid",
    "invoice_id" "uuid",
    "payment_method" "text",
    "exchange_rate" numeric(18,8) DEFAULT 1 NOT NULL,
    "workspace_currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "workspace_amount" numeric(20,8),
    "exchange_rate_source" "text",
    "exchange_rate_at" timestamp with time zone,
    "exchange_rate_date" "date"
);


ALTER TABLE "public"."expenses" OWNER TO "postgres";


COMMENT ON COLUMN "public"."expenses"."workspace_amount" IS 'Immutable workspace-currency amount captured with the transaction FX snapshot; NULL means no verified snapshot is available.';



COMMENT ON COLUMN "public"."expenses"."exchange_rate_source" IS 'Provider or identity conversion source captured with the transaction.';



CREATE TABLE IF NOT EXISTS "public"."incomes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "amount" numeric(10,2) NOT NULL,
    "description" "text",
    "category" "text",
    "date" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "title" "text",
    "reference" "text",
    "note" "text",
    "client_id" "uuid",
    "invoice_id" "uuid",
    "payment_method" "text",
    "exchange_rate" numeric(18,8) DEFAULT 1 NOT NULL,
    "workspace_currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "workspace_amount" numeric(20,8),
    "exchange_rate_source" "text",
    "exchange_rate_at" timestamp with time zone,
    "exchange_rate_date" "date"
);


ALTER TABLE "public"."incomes" OWNER TO "postgres";


COMMENT ON COLUMN "public"."incomes"."workspace_amount" IS 'Immutable workspace-currency amount captured with the transaction FX snapshot; NULL means no verified snapshot is available.';



COMMENT ON COLUMN "public"."incomes"."exchange_rate_source" IS 'Provider or identity conversion source captured with the transaction.';



CREATE TABLE IF NOT EXISTS "public"."incoming_einvoice_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "uploaded_by" "uuid" NOT NULL,
    "original_filename" "text" NOT NULL,
    "mime_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "sha256" "text" NOT NULL,
    "storage_path" "text" NOT NULL,
    "syntax" "text",
    "profile_id" "text",
    "profile_specification_id" "text",
    "processing_status" "text" NOT NULL,
    "invoice_data" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "validation_report" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "duplicate_of" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "incoming_einvoice_documents_duplicate_consistency" CHECK ((("processing_status" = 'duplicate'::"text") = ("duplicate_of" IS NOT NULL))),
    CONSTRAINT "incoming_einvoice_documents_invoice_data_check" CHECK (("jsonb_typeof"("invoice_data") = 'object'::"text")),
    CONSTRAINT "incoming_einvoice_documents_mime_type_check" CHECK (("mime_type" = ANY (ARRAY['application/pdf'::"text", 'application/xml'::"text", 'text/xml'::"text"]))),
    CONSTRAINT "incoming_einvoice_documents_processing_status_check" CHECK (("processing_status" = ANY (ARRAY['valid'::"text", 'invalid'::"text", 'duplicate'::"text"]))),
    CONSTRAINT "incoming_einvoice_documents_sha256_check" CHECK (("sha256" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "incoming_einvoice_documents_size_bytes_check" CHECK ((("size_bytes" > 0) AND ("size_bytes" <= 15728640))),
    CONSTRAINT "incoming_einvoice_documents_syntax_check" CHECK ((("syntax" IS NULL) OR ("syntax" = ANY (ARRAY['ubl-invoice'::"text", 'ubl-creditnote'::"text", 'cii'::"text"])))),
    CONSTRAINT "incoming_einvoice_documents_validation_report_check" CHECK (("jsonb_typeof"("validation_report") = 'object'::"text"))
);


ALTER TABLE "public"."incoming_einvoice_documents" OWNER TO "postgres";


COMMENT ON TABLE "public"."incoming_einvoice_documents" IS 'Private source records and validation snapshots for explicitly reviewed incoming electronic invoices. Upload does not create an expense.';



CREATE TABLE IF NOT EXISTS "public"."incoming_order_alert_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "external_order_id" "text" NOT NULL,
    "event_type" "text" DEFAULT 'order.created'::"text" NOT NULL,
    "provider_delivery_id" "text",
    "order_number" "text",
    "amount" "text",
    "currency" "text",
    "notification_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "notification_error_code" "text",
    "notified_device_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notified_at" timestamp with time zone,
    "acknowledgement_status" "text" DEFAULT 'new'::"text" NOT NULL,
    "acknowledged_at" timestamp with time zone,
    "acknowledged_by" "uuid",
    "push_attempt_count" integer DEFAULT 0 NOT NULL,
    "next_push_attempt_at" timestamp with time zone,
    "push_claimed_until" timestamp with time zone,
    "last_push_attempt_at" timestamp with time zone,
    CONSTRAINT "incoming_order_alert_events_acknowledgement_status_check" CHECK (("acknowledgement_status" = ANY (ARRAY['new'::"text", 'notified'::"text", 'seen'::"text", 'acknowledged'::"text"]))),
    CONSTRAINT "incoming_order_alert_events_notification_status_check" CHECK (("notification_status" = ANY (ARRAY['pending'::"text", 'sent'::"text", 'skipped'::"text", 'failed'::"text"]))),
    CONSTRAINT "incoming_order_alert_events_push_attempt_count_check" CHECK ((("push_attempt_count" >= 0) AND ("push_attempt_count" <= 3)))
);


ALTER TABLE "public"."incoming_order_alert_events" OWNER TO "postgres";


COMMENT ON COLUMN "public"."incoming_order_alert_events"."acknowledgement_status" IS 'Human workflow state; provider acceptance is represented separately by notification_status.';



COMMENT ON COLUMN "public"."incoming_order_alert_events"."push_attempt_count" IS 'Bounded total push attempts per event, including the initial attempt; maximum 3.';



CREATE TABLE IF NOT EXISTS "public"."invoice_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "invoice_id" "uuid" NOT NULL,
    "description" "text" NOT NULL,
    "quantity" numeric(12,2) DEFAULT 1 NOT NULL,
    "unit_price" numeric(12,2) DEFAULT 0 NOT NULL,
    "tax_rate" numeric(5,2) DEFAULT 0 NOT NULL,
    "line_total" numeric(12,2) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "unit_code" "text" DEFAULT 'piece'::"text" NOT NULL,
    "deposit_enabled" boolean DEFAULT false NOT NULL,
    "deposit_amount_per_unit" numeric(12,2) DEFAULT 0 NOT NULL,
    "deposit_currency" "text",
    "deposit_tax_mode" "text" DEFAULT 'not_configured'::"text" NOT NULL,
    "deposit_tax_rate" numeric(5,2),
    "deposit_label" "text",
    "unit" "text",
    "vat_category_code" "text",
    "tax_exemption_reason_code" "text",
    "tax_exemption_reason" "text",
    "allowances_charges" "jsonb"
);


ALTER TABLE "public"."invoice_items" OWNER TO "postgres";


COMMENT ON COLUMN "public"."invoice_items"."unit" IS 'Optional presentation unit for this invoice line; does not change quantity or totals.';



CREATE TABLE IF NOT EXISTS "public"."invoice_number_settings" (
    "company_id" "uuid" NOT NULL,
    "prefix" "text" DEFAULT ''::"text" NOT NULL,
    "separator" "text" DEFAULT '-'::"text" NOT NULL,
    "year_format" "text" DEFAULT 'yy'::"text" NOT NULL,
    "number_padding" integer DEFAULT 3 NOT NULL,
    "next_number" bigint DEFAULT 1 NOT NULL,
    "reset_annually" boolean DEFAULT true NOT NULL,
    "last_year" integer,
    "updated_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "invoice_number_settings_next_number_check" CHECK (("next_number" > 0)),
    CONSTRAINT "invoice_number_settings_number_padding_check" CHECK ((("number_padding" >= 2) AND ("number_padding" <= 8))),
    CONSTRAINT "invoice_number_settings_year_format_check" CHECK (("year_format" = ANY (ARRAY['yy'::"text", 'yyyy'::"text"])))
);


ALTER TABLE "public"."invoice_number_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."invoice_payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "invoice_id" "uuid" NOT NULL,
    "method" "text" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "currency" "text" DEFAULT 'EUR'::"text" NOT NULL,
    "paid_at" "date" DEFAULT CURRENT_DATE NOT NULL,
    "reference" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "invoice_payments_amount_check" CHECK (("amount" >= (0)::numeric)),
    CONSTRAINT "invoice_payments_method_check" CHECK (("method" = ANY (ARRAY['cash'::"text", 'bank_transfer'::"text", 'card'::"text"])))
);


ALTER TABLE "public"."invoice_payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."invoices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "client_id" "uuid",
    "invoice_number" "text" NOT NULL,
    "issue_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "due_date" "date",
    "currency" "text" NOT NULL,
    "subtotal" numeric(12,2) DEFAULT 0 NOT NULL,
    "tax_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "total" numeric(12,2) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "contract_id" "uuid",
    "issued_at" timestamp with time zone,
    "snapshot_version" smallint,
    "seller_snapshot" "jsonb",
    "buyer_snapshot" "jsonb",
    "document_snapshot" "jsonb",
    "template_snapshot" "jsonb",
    "payment_terms" "text",
    "invoice_type_code" "text",
    "supply_date" "date",
    "service_period_start" "date",
    "service_period_end" "date",
    "buyer_reference" "text",
    "purchase_order_reference" "text",
    "project_reference" "text",
    "preceding_invoice_id" "uuid",
    "allowances_charges" "jsonb",
    "vat_breakdown" "jsonb",
    CONSTRAINT "invoices_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'sent'::"text", 'paid'::"text", 'overdue'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."invoices" OWNER TO "postgres";


COMMENT ON COLUMN "public"."invoices"."document_snapshot" IS 'Immutable seller, buyer and invoice template presentation captured when an invoice first leaves draft; historical rows are intentionally not backfilled.';



COMMENT ON COLUMN "public"."invoices"."payment_terms" IS 'Payment-terms text captured for this invoice; distinct from due_date.';



COMMENT ON COLUMN "public"."invoices"."preceding_invoice_id" IS 'Optional same-workspace reference to the invoice corrected or credited by this document.';



CREATE TABLE IF NOT EXISTS "public"."issued_invoice_artifacts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "invoice_id" "uuid" NOT NULL,
    "format" "text" NOT NULL,
    "syntax" "text" NOT NULL,
    "specification_version" "text" NOT NULL,
    "validation_rules_version" "jsonb" NOT NULL,
    "validation_report" "jsonb" NOT NULL,
    "source_snapshot_sha256" "text" NOT NULL,
    "artifact_sha256" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "storage_path" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "issued_invoice_artifacts_artifact_sha256_check" CHECK (("artifact_sha256" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "issued_invoice_artifacts_format_check" CHECK (("format" = 'xrechnung-ubl'::"text")),
    CONSTRAINT "issued_invoice_artifacts_size_bytes_check" CHECK (("size_bytes" > 0)),
    CONSTRAINT "issued_invoice_artifacts_source_snapshot_sha256_check" CHECK (("source_snapshot_sha256" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "issued_invoice_artifacts_syntax_check" CHECK (("syntax" = 'UBL-2.1'::"text")),
    CONSTRAINT "issued_invoice_artifacts_validation_report_check" CHECK (("jsonb_typeof"("validation_report") = 'object'::"text")),
    CONSTRAINT "issued_invoice_artifacts_validation_rules_version_check" CHECK (("jsonb_typeof"("validation_rules_version") = 'object'::"text"))
);


ALTER TABLE "public"."issued_invoice_artifacts" OWNER TO "postgres";


COMMENT ON TABLE "public"."issued_invoice_artifacts" IS 'Immutable private electronic invoice artifacts generated from issued document snapshots; no direct client writes.';



CREATE TABLE IF NOT EXISTS "public"."location_operating_hours" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "location_id" "uuid" NOT NULL,
    "weekday" smallint NOT NULL,
    "is_open" boolean DEFAULT false NOT NULL,
    "opens_at" time without time zone,
    "closes_at" time without time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "location_operating_hours_state_check" CHECK ((((NOT "is_open") AND ("opens_at" IS NULL) AND ("closes_at" IS NULL)) OR ("is_open" AND ("opens_at" IS NOT NULL) AND ("closes_at" IS NOT NULL) AND ("closes_at" > "opens_at")))),
    CONSTRAINT "location_operating_hours_weekday_check" CHECK ((("weekday" >= 0) AND ("weekday" <= 6)))
);


ALTER TABLE "public"."location_operating_hours" OWNER TO "postgres";


COMMENT ON TABLE "public"."location_operating_hours" IS 'Location opening-hour suggestions only; changes do not modify employee schedules or shifts.';



CREATE TABLE IF NOT EXISTS "public"."locations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "address" "text",
    "city" "text" NOT NULL,
    "country" "text" NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."locations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mailbox_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "provider_account_email" "text" NOT NULL,
    "access_token_encrypted" "text",
    "refresh_token_encrypted" "text",
    "access_token_expires_at" timestamp with time zone,
    "granted_scopes" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "status" "text" DEFAULT 'connected'::"text" NOT NULL,
    "history_id" "text",
    "last_synced_at" timestamp with time zone,
    "last_error_code" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "display_name" "text",
    "provider_account_id" "text",
    "credentials_encrypted" "text",
    "last_successful_connection_at" timestamp with time zone,
    CONSTRAINT "mailbox_connections_access_token_encrypted_check" CHECK ((("access_token_encrypted" IS NULL) OR ("access_token_encrypted" ~~ 'enc:v1:%'::"text"))),
    CONSTRAINT "mailbox_connections_account_email_check" CHECK ((("char_length"("btrim"("provider_account_email")) >= 3) AND ("char_length"("btrim"("provider_account_email")) <= 320))),
    CONSTRAINT "mailbox_connections_credentials_encrypted_check" CHECK ((("credentials_encrypted" IS NULL) OR ("credentials_encrypted" ~~ 'enc:v1:%'::"text"))),
    CONSTRAINT "mailbox_connections_error_code_length_check" CHECK ((("last_error_code" IS NULL) OR ("char_length"("last_error_code") <= 100))),
    CONSTRAINT "mailbox_connections_provider_check" CHECK (("provider" = ANY (ARRAY['google'::"text", 'microsoft'::"text", 'imap'::"text"]))),
    CONSTRAINT "mailbox_connections_provider_credentials_check" CHECK ((("status" = 'disabled'::"text") OR (("provider" = ANY (ARRAY['google'::"text", 'microsoft'::"text"])) AND ("access_token_encrypted" IS NOT NULL) AND ("refresh_token_encrypted" IS NOT NULL) AND ("credentials_encrypted" IS NULL)) OR (("provider" = 'imap'::"text") AND ("access_token_encrypted" IS NULL) AND ("refresh_token_encrypted" IS NULL) AND ("credentials_encrypted" IS NOT NULL)))),
    CONSTRAINT "mailbox_connections_refresh_token_encrypted_check" CHECK ((("refresh_token_encrypted" IS NULL) OR ("refresh_token_encrypted" ~~ 'enc:v1:%'::"text"))),
    CONSTRAINT "mailbox_connections_status_check" CHECK (("status" = ANY (ARRAY['connected'::"text", 'reconnect_required'::"text", 'error'::"text", 'disabled'::"text", 'plan_restricted'::"text"])))
);


ALTER TABLE "public"."mailbox_connections" OWNER TO "postgres";


COMMENT ON TABLE "public"."mailbox_connections" IS 'Server-only workspace mailbox OAuth connections; Gmail message content remains at the provider.';



COMMENT ON COLUMN "public"."mailbox_connections"."access_token_encrypted" IS 'AES-256-GCM value produced by the Leonety server credential encryption helper.';



COMMENT ON COLUMN "public"."mailbox_connections"."refresh_token_encrypted" IS 'AES-256-GCM value produced by the Leonety server credential encryption helper.';



COMMENT ON COLUMN "public"."mailbox_connections"."status" IS 'plan_restricted retains authorization but blocks mailbox access after a plan downgrade; no credential or mail data is deleted.';



COMMENT ON COLUMN "public"."mailbox_connections"."history_id" IS 'Opaque Gmail history cursor stored as text to avoid JavaScript integer precision loss.';



COMMENT ON COLUMN "public"."mailbox_connections"."credentials_encrypted" IS 'AES-256-GCM encrypted provider-specific connection configuration; currently used only for TLS IMAP/SMTP credentials.';



CREATE TABLE IF NOT EXISTS "public"."notification_read_states" (
    "company_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "notification_key" "text" NOT NULL,
    "is_read" boolean DEFAULT true NOT NULL,
    "read_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "notification_read_states_notification_key_check" CHECK ((("char_length"("notification_key") >= 1) AND ("char_length"("notification_key") <= 512))),
    CONSTRAINT "notification_read_states_read_at_check" CHECK ((("is_read" AND ("read_at" IS NOT NULL)) OR ((NOT "is_read") AND ("read_at" IS NULL))))
);


ALTER TABLE "public"."notification_read_states" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_notification_devices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "installation_id" "uuid" NOT NULL,
    "device_label" "text" NOT NULL,
    "platform" "text" NOT NULL,
    "locale" "text" DEFAULT 'en'::"text" NOT NULL,
    "push_endpoint" "text" NOT NULL,
    "push_p256dh" "text" NOT NULL,
    "push_auth" "text" NOT NULL,
    "status" "text" DEFAULT 'enabled'::"text" NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "invalidated_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "order_notification_devices_device_label_check" CHECK ((("char_length"("device_label") >= 1) AND ("char_length"("device_label") <= 80))),
    CONSTRAINT "order_notification_devices_locale_check" CHECK (("locale" = ANY (ARRAY['en'::"text", 'de'::"text", 'ru'::"text", 'tr'::"text", 'uk'::"text", 'pl'::"text", 'fr'::"text"]))),
    CONSTRAINT "order_notification_devices_platform_check" CHECK ((("char_length"("platform") >= 1) AND ("char_length"("platform") <= 40))),
    CONSTRAINT "order_notification_devices_status_check" CHECK (("status" = ANY (ARRAY['enabled'::"text", 'invalid'::"text", 'disabled'::"text"])))
);


ALTER TABLE "public"."order_notification_devices" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_notification_settings" (
    "company_id" "uuid" NOT NULL,
    "active_device_id" "uuid",
    "enabled" boolean DEFAULT false NOT NULL,
    "foreground_sound_enabled" boolean DEFAULT true NOT NULL,
    "foreground_sound_path" "text",
    "foreground_sound_name" "text",
    "foreground_sound_mime" "text",
    "updated_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "foreground_sound_volume" numeric DEFAULT 0.7 NOT NULL,
    "last_test_at" timestamp with time zone,
    "last_test_status" "text",
    CONSTRAINT "order_notification_settings_foreground_sound_volume_check" CHECK ((("foreground_sound_volume" >= (0)::numeric) AND ("foreground_sound_volume" <= (1)::numeric))),
    CONSTRAINT "order_notification_settings_last_test_status_check" CHECK (("last_test_status" = ANY (ARRAY['request_accepted'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."order_notification_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text",
    "description" "text",
    "woo_category_id" "text",
    "shopify_category_id" "text",
    "google_category_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."product_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_channel_preferences" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "product_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "publish_requested" boolean DEFAULT false NOT NULL,
    "overrides" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "product_channel_preferences_provider_check" CHECK (("provider" = ANY (ARRAY['woocommerce'::"text", 'shopify'::"text", 'opencart'::"text", 'google_merchant'::"text", 'facebook_instagram'::"text", 'tiktok_shop'::"text", 'iss_pos'::"text", 'ebay'::"text", 'amazon_marketplace'::"text", 'kleinanzeigen'::"text", 'olx'::"text", 'uber_eats'::"text", 'just_eat_takeaway'::"text", 'glovo'::"text"])))
);


ALTER TABLE "public"."product_channel_preferences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_syncs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "product_id" "uuid" NOT NULL,
    "channel" "text" DEFAULT 'woocommerce'::"text" NOT NULL,
    "external_product_id" "text",
    "external_variant_id" "text",
    "sync_status" "text" DEFAULT 'not_synced'::"text" NOT NULL,
    "last_synced_at" timestamp with time zone,
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "connection_id" "uuid",
    "integration_connection_id" "uuid",
    "publication_status" "text" DEFAULT 'not_published'::"text" NOT NULL,
    "sync_direction" "text" DEFAULT 'leonety_to_store'::"text" NOT NULL,
    "external_updated_at" timestamp with time zone,
    "external_url" "text",
    CONSTRAINT "product_syncs_channel_check" CHECK (("channel" = ANY (ARRAY['woocommerce'::"text", 'shopify'::"text", 'opencart'::"text", 'google_merchant'::"text", 'facebook_instagram'::"text", 'tiktok_shop'::"text", 'iss_pos'::"text", 'ebay'::"text", 'amazon_marketplace'::"text", 'kleinanzeigen'::"text", 'olx'::"text", 'uber_eats'::"text", 'just_eat_takeaway'::"text", 'glovo'::"text"]))),
    CONSTRAINT "product_syncs_publication_status_check" CHECK (("publication_status" = ANY (ARRAY['not_published'::"text", 'draft'::"text", 'published'::"text", 'archived'::"text", 'sync_error'::"text"]))),
    CONSTRAINT "product_syncs_sync_direction_check" CHECK (("sync_direction" = ANY (ARRAY['store_to_leonety'::"text", 'leonety_to_store'::"text", 'bidirectional'::"text"]))),
    CONSTRAINT "product_syncs_sync_status_check" CHECK (("sync_status" = ANY (ARRAY['not_synced'::"text", 'pending'::"text", 'synced'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."product_syncs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."products" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "sku" "text",
    "barcode" "text",
    "category" "text",
    "description" "text",
    "purchase_price" numeric(12,2),
    "selling_price" numeric(12,2),
    "currency" "text" DEFAULT 'EUR'::"text" NOT NULL,
    "current_stock" numeric(14,3) DEFAULT 0 NOT NULL,
    "low_stock_threshold" numeric(14,3) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "image_url" "text",
    "woo_product_type" "text" DEFAULT 'simple'::"text" NOT NULL,
    "woo_attributes" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "woo_variants" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "category_id" "uuid",
    "unit_code" "text" DEFAULT 'piece'::"text" NOT NULL,
    "deposit_enabled" boolean DEFAULT false NOT NULL,
    "deposit_amount_per_unit" numeric(12,2) DEFAULT 0 NOT NULL,
    "deposit_currency" "text",
    "deposit_tax_mode" "text" DEFAULT 'not_configured'::"text" NOT NULL,
    "deposit_tax_rate" numeric(5,2),
    "deposit_label" "text",
    CONSTRAINT "products_low_stock_threshold_check" CHECK (("low_stock_threshold" >= (0)::numeric)),
    CONSTRAINT "products_purchase_price_check" CHECK ((("purchase_price" IS NULL) OR ("purchase_price" >= (0)::numeric))),
    CONSTRAINT "products_selling_price_check" CHECK ((("selling_price" IS NULL) OR ("selling_price" >= (0)::numeric))),
    CONSTRAINT "products_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'inactive'::"text", 'archived'::"text"]))),
    CONSTRAINT "products_woo_product_type_check" CHECK (("woo_product_type" = ANY (ARRAY['simple'::"text", 'variable'::"text"])))
);


ALTER TABLE "public"."products" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."profile_number_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."profile_number_seq" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "email" "text",
    "full_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "profile_number" bigint DEFAULT "nextval"('"public"."profile_number_seq"'::"regclass")
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shifts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "location_id" "uuid",
    "date" "date" NOT NULL,
    "start_time" time without time zone NOT NULL,
    "end_time" time without time zone NOT NULL,
    "break_minutes" integer DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'scheduled'::"text" NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "shifts_break_minutes_check" CHECK ((("break_minutes" >= 0) AND ("break_minutes" <= 1440))),
    CONSTRAINT "shifts_check" CHECK (("end_time" > "start_time")),
    CONSTRAINT "shifts_status_check" CHECK (("status" = ANY (ARRAY['scheduled'::"text", 'completed'::"text", 'cancelled'::"text", 'missed'::"text"])))
);


ALTER TABLE "public"."shifts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."store_integrations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "store_name" "text",
    "store_url" "text",
    "active" boolean DEFAULT false NOT NULL,
    "settings" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "access_token" "text",
    "refresh_token" "text",
    "merchant_id" "text",
    "last_sync_at" timestamp with time zone,
    "error_message" "text",
    "external_account_id" "text",
    "api_key" "text",
    "api_secret" "text",
    "status" "text" DEFAULT 'not_connected'::"text" NOT NULL,
    "connected_at" timestamp with time zone,
    "last_webhook_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    CONSTRAINT "store_integrations_provider_check" CHECK (("provider" = ANY (ARRAY['woocommerce'::"text", 'shopify'::"text", 'opencart'::"text", 'google_merchant'::"text", 'whatsapp_business'::"text", 'iss_pos'::"text", 'ebay'::"text", 'amazon_marketplace'::"text", 'kleinanzeigen'::"text", 'olx'::"text", 'uber_eats'::"text", 'just_eat_takeaway'::"text", 'glovo'::"text"]))),
    CONSTRAINT "store_integrations_status_check" CHECK (("status" = ANY (ARRAY['not_connected'::"text", 'connected'::"text", 'error'::"text", 'disabled'::"text"])))
);


ALTER TABLE "public"."store_integrations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."upgrade_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "requested_plan" "text" DEFAULT 'pro'::"text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reviewed_at" timestamp with time zone,
    "reviewed_by" "uuid",
    CONSTRAINT "upgrade_requests_requested_plan_check" CHECK (("requested_plan" = 'pro'::"text")),
    CONSTRAINT "upgrade_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'rejected'::"text"])))
);


ALTER TABLE "public"."upgrade_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_activity" (
    "user_id" "uuid" NOT NULL,
    "last_activity_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."user_activity" OWNER TO "postgres";


COMMENT ON TABLE "public"."user_activity" IS 'Server-only coarse Leonety activity summary; one row per auth user, not an event log.';



COMMENT ON COLUMN "public"."user_activity"."last_activity_at" IS 'Last qualifying authenticated foreground app use; writes are rate-limited to once per five minutes per user.';



CREATE TABLE IF NOT EXISTS "public"."user_subscriptions" (
    "user_id" "uuid" NOT NULL,
    "plan" "text" DEFAULT 'free'::"text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "current_period_end" timestamp with time zone,
    "updated_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "user_subscriptions_plan_check" CHECK (("plan" = ANY (ARRAY['free'::"text", 'pro'::"text"]))),
    CONSTRAINT "user_subscriptions_source_check" CHECK (("source" = ANY (ARRAY['manual'::"text", 'payment'::"text"]))),
    CONSTRAINT "user_subscriptions_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'canceled'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."user_subscriptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."whatsapp_business_numbers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "store_integration_id" "uuid" NOT NULL,
    "waba_id" "text" NOT NULL,
    "phone_number_id" "text" NOT NULL,
    "display_phone_number" "text",
    "verified_name" "text",
    "status" "text" DEFAULT 'connected'::"text" NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "encrypted_credentials" "text" NOT NULL,
    "client_creation_mode" "text" DEFAULT 'ask'::"text" NOT NULL,
    "connected_at" timestamp with time zone DEFAULT "now"(),
    "last_webhook_at" timestamp with time zone,
    "last_error" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "whatsapp_business_numbers_mode_check" CHECK (("client_creation_mode" = ANY (ARRAY['ask'::"text", 'auto_create_lead'::"text", 'never'::"text"])))
);


ALTER TABLE "public"."whatsapp_business_numbers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."whatsapp_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "phone_number_id" "text" NOT NULL,
    "business_account_id" "text",
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."whatsapp_connections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."whatsapp_webhook_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "store_integration_id" "uuid" NOT NULL,
    "provider_event_id" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "processed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."whatsapp_webhook_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."woocommerce_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "company_id" "uuid" NOT NULL,
    "store_url" "text" NOT NULL,
    "consumer_key" "text" NOT NULL,
    "consumer_secret" "text" NOT NULL,
    "inventory_sync_enabled" boolean DEFAULT false NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "order_webhook_secret" "text",
    "order_webhook_configured_at" timestamp with time zone
);


ALTER TABLE "public"."woocommerce_connections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_addon_activations" (
    "company_id" "uuid" NOT NULL,
    "addon_id" "text" NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid",
    CONSTRAINT "workspace_addon_activations_addon_id_check" CHECK (("addon_id" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::"text"))
);


ALTER TABLE "public"."workspace_addon_activations" OWNER TO "postgres";


COMMENT ON TABLE "public"."workspace_addon_activations" IS 'Workspace-scoped opt-in state for built-in addons; absence or enabled=false means disabled.';



COMMENT ON COLUMN "public"."workspace_addon_activations"."addon_id" IS 'Stable built-in addon registry identifier; this table does not load executable plugins.';



COMMENT ON COLUMN "public"."workspace_addon_activations"."enabled" IS 'Explicit workspace opt-in state. Disabling preserves the row and addon data.';



COMMENT ON COLUMN "public"."workspace_addon_activations"."updated_by" IS 'Authenticated user who last changed the activation state.';



CREATE TABLE IF NOT EXISTS "public"."workspace_addon_entitlement_selection_state" (
    "owner_id" "uuid" NOT NULL,
    "selected_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "selected_limit" integer NOT NULL,
    CONSTRAINT "workspace_addon_entitlement_selection_stat_selected_limit_check" CHECK (("selected_limit" > 0))
);


ALTER TABLE "public"."workspace_addon_entitlement_selection_state" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_addon_entitlement_selections" (
    "owner_id" "uuid" NOT NULL,
    "company_id" "uuid" NOT NULL,
    "addon_id" "text" NOT NULL,
    "selected_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "workspace_addon_entitlement_selections_addon_id_check" CHECK (("addon_id" ~ '^[a-z0-9][a-z0-9-]{0,79}$'::"text"))
);


ALTER TABLE "public"."workspace_addon_entitlement_selections" OWNER TO "postgres";


COMMENT ON TABLE "public"."workspace_addon_entitlement_selections" IS 'Explicit account-owner choices for operational addon access when active addons exceed the current entitlement; activation and addon data are preserved.';



ALTER TABLE ONLY "public"."active_timers"
    ADD CONSTRAINT "active_timers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."admin_accounts"
    ADD CONSTRAINT "admin_accounts_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."admin_accounts"
    ADD CONSTRAINT "admin_accounts_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."admin_audit_events"
    ADD CONSTRAINT "admin_audit_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_chats"
    ADD CONSTRAINT "ai_chats_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_messages"
    ADD CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."app_access"
    ADD CONSTRAINT "app_access_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."billing_customers"
    ADD CONSTRAINT "billing_customers_company_id_provider_key" UNIQUE ("company_id", "provider");



ALTER TABLE ONLY "public"."billing_customers"
    ADD CONSTRAINT "billing_customers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."billing_customers"
    ADD CONSTRAINT "billing_customers_provider_provider_customer_id_key" UNIQUE ("provider", "provider_customer_id");



ALTER TABLE ONLY "public"."billing_events"
    ADD CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."billing_events"
    ADD CONSTRAINT "billing_events_provider_provider_event_id_key" UNIQUE ("provider", "provider_event_id");



ALTER TABLE ONLY "public"."billing_payments"
    ADD CONSTRAINT "billing_payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."billing_payments"
    ADD CONSTRAINT "billing_payments_provider_provider_payment_id_key" UNIQUE ("provider", "provider_payment_id");



ALTER TABLE ONLY "public"."billing_subscriptions"
    ADD CONSTRAINT "billing_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."billing_subscriptions"
    ADD CONSTRAINT "billing_subscriptions_provider_provider_subscription_id_key" UNIQUE ("provider", "provider_subscription_id");



ALTER TABLE ONLY "public"."cash_book_entries"
    ADD CONSTRAINT "cash_book_entries_company_register_id_key" UNIQUE ("company_id", "register_id", "id");



ALTER TABLE ONLY "public"."cash_book_entries"
    ADD CONSTRAINT "cash_book_entries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_book_period_closures"
    ADD CONSTRAINT "cash_book_period_closures_idempotency_key" UNIQUE ("company_id", "register_id", "idempotency_key");



ALTER TABLE ONLY "public"."cash_book_period_closures"
    ADD CONSTRAINT "cash_book_period_closures_period_key" UNIQUE ("company_id", "register_id", "period_type", "period_start");



ALTER TABLE ONLY "public"."cash_book_period_closures"
    ADD CONSTRAINT "cash_book_period_closures_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_book_period_closures"
    ADD CONSTRAINT "cash_book_period_closures_scope_key" UNIQUE ("company_id", "register_id", "id");



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_entry_identity" UNIQUE ("company_id", "register_id", "entry_id", "id");



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_idempotency_key" UNIQUE ("company_id", "register_id", "idempotency_key");



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_scope_key" UNIQUE ("company_id", "register_id", "id");



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_storage_path_key" UNIQUE ("storage_path");



ALTER TABLE ONLY "public"."cash_book_receipt_details"
    ADD CONSTRAINT "cash_book_receipt_details_pkey" PRIMARY KEY ("receipt_id");



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_entry_key" UNIQUE ("company_id", "register_id", "ledger_entry_id");



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_idempotency_key" UNIQUE ("company_id", "register_id", "idempotency_key");



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_one_per_count" UNIQUE ("company_id", "register_id", "reconciliation_id");



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_scope_key" UNIQUE ("company_id", "register_id", "id");



ALTER TABLE ONLY "public"."cash_book_reconciliations"
    ADD CONSTRAINT "cash_book_reconciliations_idempotency_key" UNIQUE ("company_id", "register_id", "idempotency_key");



ALTER TABLE ONLY "public"."cash_book_reconciliations"
    ADD CONSTRAINT "cash_book_reconciliations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_book_reconciliations"
    ADD CONSTRAINT "cash_book_reconciliations_scope_key" UNIQUE ("company_id", "register_id", "id");



ALTER TABLE ONLY "public"."cash_book_registers"
    ADD CONSTRAINT "cash_book_registers_company_id_id_key" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."cash_book_registers"
    ADD CONSTRAINT "cash_book_registers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cash_book_settings"
    ADD CONSTRAINT "cash_book_settings_pkey" PRIMARY KEY ("company_id");



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_idempotency" UNIQUE ("company_id", "idempotency_key");



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_identity" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."companies"
    ADD CONSTRAINT "companies_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contract_versions"
    ADD CONSTRAINT "contract_versions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contracts"
    ADD CONSTRAINT "contracts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_document_requirements"
    ADD CONSTRAINT "employee_document_requirements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_document_requirements"
    ADD CONSTRAINT "employee_document_requirements_type_unique" UNIQUE ("employee_id", "document_type");



ALTER TABLE ONLY "public"."employee_document_settings"
    ADD CONSTRAINT "employee_document_settings_pkey" PRIMARY KEY ("employee_id");



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_storage_path_key" UNIQUE ("storage_path");



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_type_unique" UNIQUE ("employee_id", "document_type");



ALTER TABLE ONLY "public"."employee_number_settings"
    ADD CONSTRAINT "employee_number_settings_pkey" PRIMARY KEY ("company_id");



ALTER TABLE ONLY "public"."employee_weekly_schedules"
    ADD CONSTRAINT "employee_weekly_schedules_company_employee_weekday_key" UNIQUE ("company_id", "employee_id", "weekday");



ALTER TABLE ONLY "public"."employee_weekly_schedules"
    ADD CONSTRAINT "employee_weekly_schedules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_company_id_id_key" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."exchange_rates"
    ADD CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."incomes"
    ADD CONSTRAINT "incomes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."incoming_einvoice_documents"
    ADD CONSTRAINT "incoming_einvoice_documents_company_id_id_unique" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."incoming_einvoice_documents"
    ADD CONSTRAINT "incoming_einvoice_documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."incoming_einvoice_documents"
    ADD CONSTRAINT "incoming_einvoice_documents_storage_path_key" UNIQUE ("storage_path");



ALTER TABLE ONLY "public"."incoming_order_alert_events"
    ADD CONSTRAINT "incoming_order_alert_events_dedup_unique" UNIQUE ("company_id", "provider", "external_order_id", "event_type");



ALTER TABLE ONLY "public"."incoming_order_alert_events"
    ADD CONSTRAINT "incoming_order_alert_events_pkey" PRIMARY KEY ("id");



ALTER TABLE "public"."invoice_items"
    ADD CONSTRAINT "invoice_items_einvoice_allowances_array_check" CHECK ((("allowances_charges" IS NULL) OR ("jsonb_typeof"("allowances_charges") = 'array'::"text"))) NOT VALID;



ALTER TABLE ONLY "public"."invoice_items"
    ADD CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."invoice_number_settings"
    ADD CONSTRAINT "invoice_number_settings_pkey" PRIMARY KEY ("company_id");



ALTER TABLE ONLY "public"."invoice_payments"
    ADD CONSTRAINT "invoice_payments_pkey" PRIMARY KEY ("id");



ALTER TABLE "public"."invoices"
    ADD CONSTRAINT "invoices_einvoice_allowances_array_check" CHECK ((("allowances_charges" IS NULL) OR ("jsonb_typeof"("allowances_charges") = 'array'::"text"))) NOT VALID;



ALTER TABLE "public"."invoices"
    ADD CONSTRAINT "invoices_einvoice_service_period_order_check" CHECK ((("service_period_start" IS NULL) OR ("service_period_end" IS NULL) OR ("service_period_start" <= "service_period_end"))) NOT VALID;



ALTER TABLE "public"."invoices"
    ADD CONSTRAINT "invoices_einvoice_vat_breakdown_array_check" CHECK ((("vat_breakdown" IS NULL) OR ("jsonb_typeof"("vat_breakdown") = 'array'::"text"))) NOT VALID;



ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."issued_invoice_artifacts"
    ADD CONSTRAINT "issued_invoice_artifacts_company_id_id_unique" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."issued_invoice_artifacts"
    ADD CONSTRAINT "issued_invoice_artifacts_invoice_format_unique" UNIQUE ("company_id", "invoice_id", "format");



ALTER TABLE ONLY "public"."issued_invoice_artifacts"
    ADD CONSTRAINT "issued_invoice_artifacts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."issued_invoice_artifacts"
    ADD CONSTRAINT "issued_invoice_artifacts_storage_path_key" UNIQUE ("storage_path");



ALTER TABLE ONLY "public"."location_operating_hours"
    ADD CONSTRAINT "location_operating_hours_company_location_weekday_key" UNIQUE ("company_id", "location_id", "weekday");



ALTER TABLE ONLY "public"."location_operating_hours"
    ADD CONSTRAINT "location_operating_hours_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."locations"
    ADD CONSTRAINT "locations_company_id_id_key" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."locations"
    ADD CONSTRAINT "locations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."mailbox_connections"
    ADD CONSTRAINT "mailbox_connections_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notification_read_states"
    ADD CONSTRAINT "notification_read_states_pkey" PRIMARY KEY ("company_id", "user_id", "notification_key");



ALTER TABLE ONLY "public"."order_notification_devices"
    ADD CONSTRAINT "order_notification_devices_company_id_id_unique" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."order_notification_devices"
    ADD CONSTRAINT "order_notification_devices_company_installation_unique" UNIQUE ("company_id", "installation_id");



ALTER TABLE ONLY "public"."order_notification_devices"
    ADD CONSTRAINT "order_notification_devices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."order_notification_settings"
    ADD CONSTRAINT "order_notification_settings_pkey" PRIMARY KEY ("company_id");



ALTER TABLE ONLY "public"."product_categories"
    ADD CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."product_channel_preferences"
    ADD CONSTRAINT "product_channel_preferences_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."product_syncs"
    ADD CONSTRAINT "product_syncs_company_id_product_id_channel_key" UNIQUE ("company_id", "product_id", "channel");



ALTER TABLE ONLY "public"."product_syncs"
    ADD CONSTRAINT "product_syncs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_company_id_id_key" UNIQUE ("company_id", "id");



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."store_integrations"
    ADD CONSTRAINT "store_integrations_company_id_provider_key" UNIQUE ("company_id", "provider");



ALTER TABLE ONLY "public"."store_integrations"
    ADD CONSTRAINT "store_integrations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."time_entries"
    ADD CONSTRAINT "time_entries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."upgrade_requests"
    ADD CONSTRAINT "upgrade_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_activity"
    ADD CONSTRAINT "user_activity_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."whatsapp_business_numbers"
    ADD CONSTRAINT "whatsapp_business_numbers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."whatsapp_business_numbers"
    ADD CONSTRAINT "whatsapp_business_numbers_unique_company_phone" UNIQUE ("company_id", "phone_number_id");



ALTER TABLE ONLY "public"."whatsapp_connections"
    ADD CONSTRAINT "whatsapp_connections_phone_number_id_key" UNIQUE ("phone_number_id");



ALTER TABLE ONLY "public"."whatsapp_connections"
    ADD CONSTRAINT "whatsapp_connections_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."whatsapp_webhook_events"
    ADD CONSTRAINT "whatsapp_webhook_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."whatsapp_webhook_events"
    ADD CONSTRAINT "whatsapp_webhook_events_store_integration_id_provider_event_key" UNIQUE ("store_integration_id", "provider_event_id");



ALTER TABLE ONLY "public"."woocommerce_connections"
    ADD CONSTRAINT "woocommerce_connections_company_id_key" UNIQUE ("company_id");



ALTER TABLE ONLY "public"."woocommerce_connections"
    ADD CONSTRAINT "woocommerce_connections_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspace_addon_activations"
    ADD CONSTRAINT "workspace_addon_activations_pkey" PRIMARY KEY ("company_id", "addon_id");



ALTER TABLE ONLY "public"."workspace_addon_entitlement_selection_state"
    ADD CONSTRAINT "workspace_addon_entitlement_selection_state_pkey" PRIMARY KEY ("owner_id");



ALTER TABLE ONLY "public"."workspace_addon_entitlement_selections"
    ADD CONSTRAINT "workspace_addon_entitlement_selections_pkey" PRIMARY KEY ("owner_id", "company_id", "addon_id");



CREATE INDEX "active_timers_company_id_idx" ON "public"."active_timers" USING "btree" ("company_id");



CREATE INDEX "active_timers_started_at_idx" ON "public"."active_timers" USING "btree" ("started_at");



CREATE INDEX "admin_audit_events_admin_idx" ON "public"."admin_audit_events" USING "btree" ("admin_user_id", "created_at" DESC);



CREATE INDEX "admin_audit_events_target_created_idx" ON "public"."admin_audit_events" USING "btree" ("target_user_id", "created_at" DESC);



CREATE INDEX "admin_audit_events_target_idx" ON "public"."admin_audit_events" USING "btree" ("target_user_id", "created_at" DESC);



CREATE INDEX "app_access_active_idx" ON "public"."app_access" USING "btree" ("active");



CREATE INDEX "app_access_company_active_idx" ON "public"."app_access" USING "btree" ("company_id", "active");



CREATE UNIQUE INDEX "app_access_company_id_key" ON "public"."app_access" USING "btree" ("company_id");



CREATE UNIQUE INDEX "app_access_company_unique" ON "public"."app_access" USING "btree" ("company_id");



CREATE INDEX "app_access_tier_idx" ON "public"."app_access" USING "btree" ("tier");



CREATE INDEX "billing_customers_company_idx" ON "public"."billing_customers" USING "btree" ("company_id");



CREATE INDEX "billing_customers_user_idx" ON "public"."billing_customers" USING "btree" ("user_id");



CREATE INDEX "billing_events_processed_at_idx" ON "public"."billing_events" USING "btree" ("processed_at");



CREATE INDEX "billing_events_provider_idx" ON "public"."billing_events" USING "btree" ("provider", "event_type");



CREATE INDEX "billing_payments_company_idx" ON "public"."billing_payments" USING "btree" ("company_id");



CREATE INDEX "billing_subscriptions_company_idx" ON "public"."billing_subscriptions" USING "btree" ("company_id");



CREATE INDEX "billing_subscriptions_company_plan_status_idx" ON "public"."billing_subscriptions" USING "btree" ("company_id", "plan", "status");



CREATE INDEX "billing_subscriptions_company_status_idx" ON "public"."billing_subscriptions" USING "btree" ("company_id", "status");



CREATE INDEX "billing_subscriptions_customer_idx" ON "public"."billing_subscriptions" USING "btree" ("billing_customer_id");



CREATE INDEX "cash_book_entries_chronology_idx" ON "public"."cash_book_entries" USING "btree" ("company_id", "register_id", "entry_date", "created_at", "id");



CREATE INDEX "cash_book_entries_transfer_idx" ON "public"."cash_book_entries" USING "btree" ("company_id", "transfer_id") WHERE ("transfer_id" IS NOT NULL);



CREATE UNIQUE INDEX "cash_book_idempotency_unique" ON "public"."cash_book_entries" USING "btree" ("company_id", "register_id", "idempotency_key");



CREATE UNIQUE INDEX "cash_book_one_opening_per_register" ON "public"."cash_book_entries" USING "btree" ("company_id", "register_id") WHERE ("entry_kind" = 'opening'::"text");



CREATE UNIQUE INDEX "cash_book_one_reversal_per_entry" ON "public"."cash_book_entries" USING "btree" ("company_id", "register_id", "reverses_entry_id") WHERE ("reverses_entry_id" IS NOT NULL);



CREATE INDEX "cash_book_period_closures_history" ON "public"."cash_book_period_closures" USING "btree" ("company_id", "register_id", "period_start" DESC, "closed_at" DESC, "id" DESC);



CREATE INDEX "cash_book_receipt_attachments_history" ON "public"."cash_book_receipt_attachments" USING "btree" ("company_id", "register_id", "uploaded_at" DESC, "id" DESC);



CREATE INDEX "cash_book_receipt_details_entry_history" ON "public"."cash_book_receipt_details" USING "btree" ("company_id", "register_id", "entry_id", "receipt_date", "receipt_id");



CREATE UNIQUE INDEX "cash_book_receipt_details_one_replacement" ON "public"."cash_book_receipt_details" USING "btree" ("company_id", "register_id", "supersedes_receipt_id") WHERE ("supersedes_receipt_id" IS NOT NULL);



CREATE INDEX "cash_book_reconciliation_adjustments_history" ON "public"."cash_book_reconciliation_adjustments" USING "btree" ("company_id", "register_id", "created_at" DESC, "id" DESC);



CREATE INDEX "cash_book_reconciliations_history" ON "public"."cash_book_reconciliations" USING "btree" ("company_id", "register_id", "count_date" DESC, "counted_at" DESC, "id" DESC);



CREATE INDEX "cash_book_transfers_destination_history" ON "public"."cash_book_transfers" USING "btree" ("company_id", "destination_register_id", "transfer_date", "id");



CREATE UNIQUE INDEX "cash_book_transfers_one_reversal_per_transfer" ON "public"."cash_book_transfers" USING "btree" ("company_id", "reversal_of_transfer_id") WHERE ("reversal_of_transfer_id" IS NOT NULL);



CREATE INDEX "cash_book_transfers_source_history" ON "public"."cash_book_transfers" USING "btree" ("company_id", "source_register_id", "transfer_date", "id");



CREATE INDEX "cash_book_transfers_workspace_history" ON "public"."cash_book_transfers" USING "btree" ("company_id", "transfer_date" DESC, "created_at" DESC, "id" DESC);



CREATE INDEX "clients_company_created_at_idx" ON "public"."clients" USING "btree" ("company_id", "created_at");



CREATE INDEX "clients_company_email_idx" ON "public"."clients" USING "btree" ("company_id", "email");



CREATE INDEX "clients_company_id_idx" ON "public"."clients" USING "btree" ("company_id");



CREATE INDEX "clients_company_phone_idx" ON "public"."clients" USING "btree" ("company_id", "phone");



CREATE INDEX "clients_company_source_external_idx" ON "public"."clients" USING "btree" ("company_id", "source", "external_id") WHERE (("source" IS NOT NULL) AND ("external_id" IS NOT NULL));



CREATE INDEX "contract_versions_company_created_idx" ON "public"."contract_versions" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "contract_versions_contract_created_idx" ON "public"."contract_versions" USING "btree" ("contract_id", "created_at" DESC);



CREATE INDEX "contracts_company_client_idx" ON "public"."contracts" USING "btree" ("company_id", "client_id") WHERE ("client_id" IS NOT NULL);



CREATE UNIQUE INDEX "contracts_company_id_id_unique" ON "public"."contracts" USING "btree" ("company_id", "id");



CREATE UNIQUE INDEX "contracts_company_reference_unique" ON "public"."contracts" USING "btree" ("company_id", "reference");



CREATE INDEX "contracts_company_status_idx" ON "public"."contracts" USING "btree" ("company_id", "status");



CREATE INDEX "contracts_company_updated_idx" ON "public"."contracts" USING "btree" ("company_id", "updated_at" DESC);



CREATE INDEX "employee_document_requirements_employee_idx" ON "public"."employee_document_requirements" USING "btree" ("company_id", "employee_id");



CREATE INDEX "employee_documents_company_employee_idx" ON "public"."employee_documents" USING "btree" ("company_id", "employee_id", "updated_at" DESC);



CREATE INDEX "employee_documents_expiration_idx" ON "public"."employee_documents" USING "btree" ("company_id", "expiration_date") WHERE ("expiration_date" IS NOT NULL);



CREATE INDEX "employee_weekly_schedules_company_location_idx" ON "public"."employee_weekly_schedules" USING "btree" ("company_id", "location_id") WHERE ("location_id" IS NOT NULL);



CREATE INDEX "employees_company_country_idx" ON "public"."employees" USING "btree" ("company_id", "country_code") WHERE ("country_code" IS NOT NULL);



CREATE INDEX "employees_company_employee_number_search_idx" ON "public"."employees" USING "btree" ("company_id", "lower"("employee_number") "text_pattern_ops") WHERE (("employee_number" IS NOT NULL) AND ("btrim"("employee_number") <> ''::"text"));



CREATE UNIQUE INDEX "employees_company_employee_number_unique" ON "public"."employees" USING "btree" ("company_id", "lower"("btrim"("employee_number"))) WHERE (("employee_number" IS NOT NULL) AND ("btrim"("employee_number") <> ''::"text"));



CREATE INDEX "employees_company_id_idx" ON "public"."employees" USING "btree" ("company_id");



CREATE INDEX "employees_company_idx" ON "public"."employees" USING "btree" ("company_id");



CREATE INDEX "employees_company_start_date_idx" ON "public"."employees" USING "btree" ("company_id", "employment_start_date" DESC NULLS LAST);



CREATE INDEX "employees_company_status_idx" ON "public"."employees" USING "btree" ("company_id", "status");



CREATE INDEX "exchange_rates_lookup_idx" ON "public"."exchange_rates" USING "btree" ("base_currency", "quote_currency", "rate_date" DESC);



CREATE UNIQUE INDEX "exchange_rates_unique_pair_per_day" ON "public"."exchange_rates" USING "btree" ("base_currency", "quote_currency", "rate_date");



CREATE INDEX "expenses_company_client_idx" ON "public"."expenses" USING "btree" ("company_id", "client_id") WHERE ("client_id" IS NOT NULL);



CREATE INDEX "expenses_company_invoice_idx" ON "public"."expenses" USING "btree" ("company_id", "invoice_id") WHERE ("invoice_id" IS NOT NULL);



CREATE INDEX "idx_active_timers_company_id" ON "public"."active_timers" USING "btree" ("company_id");



CREATE INDEX "idx_active_timers_user_id" ON "public"."active_timers" USING "btree" ("user_id");



CREATE INDEX "idx_companies_owner_id" ON "public"."companies" USING "btree" ("owner_id");



CREATE INDEX "idx_expenses_company_id" ON "public"."expenses" USING "btree" ("company_id");



CREATE INDEX "idx_incomes_company_id" ON "public"."incomes" USING "btree" ("company_id");



CREATE INDEX "idx_time_entries_company_id" ON "public"."time_entries" USING "btree" ("company_id");



CREATE INDEX "incomes_company_client_idx" ON "public"."incomes" USING "btree" ("company_id", "client_id") WHERE ("client_id" IS NOT NULL);



CREATE INDEX "incomes_company_invoice_idx" ON "public"."incomes" USING "btree" ("company_id", "invoice_id") WHERE ("invoice_id" IS NOT NULL);



CREATE UNIQUE INDEX "incomes_one_per_invoice_idx" ON "public"."incomes" USING "btree" ("company_id", "invoice_id") WHERE ("invoice_id" IS NOT NULL);



CREATE INDEX "incoming_einvoice_documents_company_created_idx" ON "public"."incoming_einvoice_documents" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "incoming_einvoice_documents_company_hash_idx" ON "public"."incoming_einvoice_documents" USING "btree" ("company_id", "sha256");



CREATE INDEX "incoming_einvoice_documents_company_invoice_idx" ON "public"."incoming_einvoice_documents" USING "btree" ("company_id", (("invoice_data" #>> '{summary,number}'::"text"[])));



CREATE INDEX "incoming_order_alert_events_company_created_idx" ON "public"."incoming_order_alert_events" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "incoming_order_alert_events_escalation_idx" ON "public"."incoming_order_alert_events" USING "btree" ("next_push_attempt_at") WHERE (("acknowledgement_status" <> 'acknowledged'::"text") AND ("push_attempt_count" < 3));



CREATE INDEX "invoice_items_invoice_id_idx" ON "public"."invoice_items" USING "btree" ("invoice_id");



CREATE INDEX "invoice_payments_company_id_idx" ON "public"."invoice_payments" USING "btree" ("company_id");



CREATE INDEX "invoice_payments_invoice_id_idx" ON "public"."invoice_payments" USING "btree" ("invoice_id");



CREATE INDEX "invoices_client_id_idx" ON "public"."invoices" USING "btree" ("client_id");



CREATE INDEX "invoices_company_contract_idx" ON "public"."invoices" USING "btree" ("company_id", "contract_id") WHERE ("contract_id" IS NOT NULL);



CREATE UNIQUE INDEX "invoices_company_id_id_unique" ON "public"."invoices" USING "btree" ("company_id", "id");



CREATE INDEX "invoices_company_id_idx" ON "public"."invoices" USING "btree" ("company_id");



CREATE UNIQUE INDEX "invoices_company_invoice_number_unique" ON "public"."invoices" USING "btree" ("company_id", "invoice_number");



CREATE INDEX "invoices_company_status_idx" ON "public"."invoices" USING "btree" ("company_id", "status");



CREATE INDEX "issued_invoice_artifacts_invoice_idx" ON "public"."issued_invoice_artifacts" USING "btree" ("company_id", "invoice_id", "created_at" DESC);



CREATE INDEX "locations_company_id_idx" ON "public"."locations" USING "btree" ("company_id");



CREATE INDEX "locations_company_idx" ON "public"."locations" USING "btree" ("company_id");



CREATE INDEX "mailbox_connections_company_created_idx" ON "public"."mailbox_connections" USING "btree" ("company_id", "created_at", "id");



CREATE UNIQUE INDEX "mailbox_connections_company_provider_account_unique" ON "public"."mailbox_connections" USING "btree" ("company_id", "provider", "lower"("btrim"("provider_account_email")));



CREATE INDEX "mailbox_connections_company_status_idx" ON "public"."mailbox_connections" USING "btree" ("company_id", "status");



CREATE INDEX "notification_read_states_user_workspace_idx" ON "public"."notification_read_states" USING "btree" ("company_id", "user_id", "is_read");



CREATE INDEX "order_notification_devices_company_status_idx" ON "public"."order_notification_devices" USING "btree" ("company_id", "status");



CREATE INDEX "product_categories_company_idx" ON "public"."product_categories" USING "btree" ("company_id");



CREATE UNIQUE INDEX "product_categories_company_name_unique" ON "public"."product_categories" USING "btree" ("company_id", "lower"("name"));



CREATE INDEX "product_channel_preferences_company_product_idx" ON "public"."product_channel_preferences" USING "btree" ("company_id", "product_id");



CREATE UNIQUE INDEX "product_channel_preferences_unique" ON "public"."product_channel_preferences" USING "btree" ("company_id", "product_id", "provider");



CREATE INDEX "product_syncs_channel_idx" ON "public"."product_syncs" USING "btree" ("company_id", "channel");



CREATE INDEX "product_syncs_company_channel_status_idx" ON "public"."product_syncs" USING "btree" ("company_id", "channel", "sync_status");



CREATE INDEX "product_syncs_company_idx" ON "public"."product_syncs" USING "btree" ("company_id");



CREATE UNIQUE INDEX "product_syncs_company_product_channel_unique" ON "public"."product_syncs" USING "btree" ("company_id", "product_id", "channel");



CREATE UNIQUE INDEX "product_syncs_connection_external_unique" ON "public"."product_syncs" USING "btree" ("connection_id", "channel", "external_product_id") WHERE (("connection_id" IS NOT NULL) AND ("external_product_id" IS NOT NULL));



CREATE INDEX "product_syncs_connection_idx" ON "public"."product_syncs" USING "btree" ("connection_id");



CREATE INDEX "product_syncs_product_idx" ON "public"."product_syncs" USING "btree" ("product_id");



CREATE UNIQUE INDEX "products_barcode_unique" ON "public"."products" USING "btree" ("company_id", "barcode") WHERE (("barcode" IS NOT NULL) AND ("btrim"("barcode") <> ''::"text"));



CREATE UNIQUE INDEX "products_company_barcode_unique" ON "public"."products" USING "btree" ("company_id", "barcode") WHERE (("barcode" IS NOT NULL) AND ("btrim"("barcode") <> ''::"text"));



CREATE INDEX "products_company_id_idx" ON "public"."products" USING "btree" ("company_id");



CREATE UNIQUE INDEX "products_company_sku_unique" ON "public"."products" USING "btree" ("company_id", "lower"("sku")) WHERE (("sku" IS NOT NULL) AND ("btrim"("sku") <> ''::"text"));



CREATE INDEX "products_company_status_idx" ON "public"."products" USING "btree" ("company_id", "status");



CREATE UNIQUE INDEX "products_sku_unique" ON "public"."products" USING "btree" ("company_id", "lower"("sku")) WHERE (("sku" IS NOT NULL) AND ("btrim"("sku") <> ''::"text"));



CREATE UNIQUE INDEX "profiles_profile_number_unique" ON "public"."profiles" USING "btree" ("profile_number");



CREATE INDEX "shifts_company_date_idx" ON "public"."shifts" USING "btree" ("company_id", "date");



CREATE INDEX "shifts_employee_date_idx" ON "public"."shifts" USING "btree" ("employee_id", "date");



CREATE UNIQUE INDEX "shifts_exact_unique" ON "public"."shifts" USING "btree" ("company_id", "employee_id", "date", "start_time", "end_time") WHERE ("status" <> 'cancelled'::"text");



CREATE INDEX "shifts_location_date_idx" ON "public"."shifts" USING "btree" ("location_id", "date");



CREATE UNIQUE INDEX "shifts_no_exact_duplicate_idx" ON "public"."shifts" USING "btree" ("company_id", "employee_id", "date", "start_time", "end_time") WHERE ("status" <> 'cancelled'::"text");



CREATE INDEX "stock_movements_company_created_idx" ON "public"."stock_movements" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "stock_movements_company_idx" ON "public"."stock_movements" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "stock_movements_company_product_created_idx" ON "public"."stock_movements" USING "btree" ("company_id", "product_id", "created_at" DESC);



CREATE INDEX "stock_movements_linked_expense_idx" ON "public"."stock_movements" USING "btree" ("company_id", "linked_expense_id") WHERE ("linked_expense_id" IS NOT NULL);



CREATE INDEX "stock_movements_product_created_idx" ON "public"."stock_movements" USING "btree" ("product_id", "created_at" DESC);



CREATE INDEX "store_integrations_company_id_idx" ON "public"."store_integrations" USING "btree" ("company_id");



CREATE INDEX "store_integrations_company_idx" ON "public"."store_integrations" USING "btree" ("company_id");



CREATE UNIQUE INDEX "store_integrations_company_provider_unique" ON "public"."store_integrations" USING "btree" ("company_id", "provider");



CREATE INDEX "store_integrations_external_account_idx" ON "public"."store_integrations" USING "btree" ("company_id", "provider", "external_account_id") WHERE ("external_account_id" IS NOT NULL);



CREATE INDEX "store_integrations_food_marketplace_idx" ON "public"."store_integrations" USING "btree" ("company_id", "provider", "merchant_id") WHERE ("provider" = ANY (ARRAY['uber_eats'::"text", 'just_eat_takeaway'::"text", 'glovo'::"text"]));



CREATE INDEX "store_integrations_provider_idx" ON "public"."store_integrations" USING "btree" ("company_id", "provider");



CREATE INDEX "store_integrations_whatsapp_phone_idx" ON "public"."store_integrations" USING "btree" ("provider", "merchant_id") WHERE (("provider" = 'whatsapp_business'::"text") AND ("merchant_id" IS NOT NULL));



CREATE INDEX "store_integrations_whatsapp_waba_idx" ON "public"."store_integrations" USING "btree" ("provider", "external_account_id") WHERE (("provider" = 'whatsapp_business'::"text") AND ("external_account_id" IS NOT NULL));



CREATE UNIQUE INDEX "upgrade_requests_one_pending_pro_per_company" ON "public"."upgrade_requests" USING "btree" ("company_id", "requested_plan") WHERE ("status" = 'pending'::"text");



CREATE INDEX "whatsapp_business_numbers_company_idx" ON "public"."whatsapp_business_numbers" USING "btree" ("company_id");



CREATE UNIQUE INDEX "whatsapp_business_numbers_company_phone_unique" ON "public"."whatsapp_business_numbers" USING "btree" ("company_id", "phone_number_id");



CREATE INDEX "whatsapp_business_numbers_phone_idx" ON "public"."whatsapp_business_numbers" USING "btree" ("phone_number_id");



CREATE INDEX "whatsapp_connections_company_idx" ON "public"."whatsapp_connections" USING "btree" ("company_id");



CREATE INDEX "whatsapp_webhook_events_company_idx" ON "public"."whatsapp_webhook_events" USING "btree" ("company_id", "created_at" DESC);



CREATE INDEX "whatsapp_webhook_events_connection_idx" ON "public"."whatsapp_webhook_events" USING "btree" ("store_integration_id", "created_at" DESC);



CREATE INDEX "workspace_addon_entitlement_selections_company_idx" ON "public"."workspace_addon_entitlement_selections" USING "btree" ("company_id", "addon_id");



CREATE OR REPLACE TRIGGER "app_access_lock_addon_entitlement" BEFORE INSERT OR UPDATE OF "tier", "active", "expires_at", "manual_override" ON "public"."app_access" FOR EACH ROW EXECUTE FUNCTION "public"."lock_account_addon_entitlement_v1"();



CREATE OR REPLACE TRIGGER "billing_subscriptions_lock_addon_entitlement" BEFORE INSERT OR UPDATE OF "plan", "status", "current_period_end" ON "public"."billing_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."lock_account_addon_entitlement_v1"();



CREATE OR REPLACE TRIGGER "cash_book_entries_append_only" BEFORE DELETE OR UPDATE ON "public"."cash_book_entries" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_entry_append_only"();



CREATE OR REPLACE TRIGGER "cash_book_entries_require_opening_first" BEFORE INSERT ON "public"."cash_book_entries" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_require_opening_first"();



CREATE OR REPLACE TRIGGER "cash_book_entries_validate_date" BEFORE INSERT ON "public"."cash_book_entries" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_validate_entry_date"();



CREATE OR REPLACE TRIGGER "cash_book_period_closures_immutable" BEFORE DELETE OR UPDATE ON "public"."cash_book_period_closures" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_history_immutable"();



CREATE OR REPLACE TRIGGER "cash_book_receipt_attachments_immutable" BEFORE DELETE OR UPDATE ON "public"."cash_book_receipt_attachments" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_receipt_immutable"();



CREATE OR REPLACE TRIGGER "cash_book_receipt_details_immutable" BEFORE DELETE OR UPDATE ON "public"."cash_book_receipt_details" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_receipt_details_immutable"();



CREATE OR REPLACE TRIGGER "cash_book_reconciliation_adjustments_immutable" BEFORE DELETE OR UPDATE ON "public"."cash_book_reconciliation_adjustments" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_history_immutable"();



CREATE OR REPLACE TRIGGER "cash_book_reconciliations_immutable" BEFORE DELETE OR UPDATE ON "public"."cash_book_reconciliations" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_history_immutable"();



CREATE OR REPLACE TRIGGER "cash_book_registers_identity" BEFORE DELETE OR UPDATE ON "public"."cash_book_registers" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_register_identity"();



CREATE OR REPLACE TRIGGER "cash_book_settings_set_audit" BEFORE INSERT OR UPDATE ON "public"."cash_book_settings" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_settings_audit_v1"();



CREATE OR REPLACE TRIGGER "cash_book_transfers_append_only" BEFORE DELETE OR UPDATE ON "public"."cash_book_transfers" FOR EACH ROW EXECUTE FUNCTION "public"."cash_book_guard_transfer_append_only"();



CREATE OR REPLACE TRIGGER "enforce_invoice_contract_scope_trigger" BEFORE INSERT OR UPDATE OF "company_id", "contract_id", "client_id" ON "public"."invoices" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_invoice_contract_scope"();



CREATE OR REPLACE TRIGGER "issued_invoice_artifacts_immutable" BEFORE DELETE OR UPDATE ON "public"."issued_invoice_artifacts" FOR EACH ROW EXECUTE FUNCTION "public"."reject_issued_invoice_artifact_mutation"();



CREATE OR REPLACE TRIGGER "trg_apply_billing_subscription_to_app_access" AFTER INSERT OR UPDATE OF "status", "current_period_end", "plan" ON "public"."billing_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."apply_billing_subscription_to_app_access"();



CREATE OR REPLACE TRIGGER "trg_enforce_active_timer_limit" BEFORE INSERT ON "public"."active_timers" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_active_timer_limit"();



CREATE OR REPLACE TRIGGER "trg_enforce_free_client_monthly_limit" BEFORE INSERT ON "public"."clients" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_free_client_monthly_limit"();



CREATE OR REPLACE TRIGGER "trg_enforce_max_7_active_timers" BEFORE INSERT ON "public"."active_timers" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_max_7_active_timers"();



CREATE OR REPLACE TRIGGER "trg_enforce_workspace_entitlement_limit" BEFORE INSERT ON "public"."companies" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_workspace_entitlement_limit"();



CREATE OR REPLACE TRIGGER "trg_guard_contract_finalized_immutability" BEFORE DELETE OR UPDATE ON "public"."contracts" FOR EACH ROW EXECUTE FUNCTION "public"."guard_contract_finalized_immutability"();



CREATE OR REPLACE TRIGGER "trg_guard_contract_version_immutability" BEFORE INSERT OR DELETE OR UPDATE ON "public"."contract_versions" FOR EACH ROW EXECUTE FUNCTION "public"."guard_contract_version_immutability"();



CREATE OR REPLACE TRIGGER "trg_guard_employee_number_settings_counter" BEFORE INSERT OR UPDATE ON "public"."employee_number_settings" FOR EACH ROW EXECUTE FUNCTION "public"."guard_employee_number_settings_counter"();



CREATE OR REPLACE TRIGGER "trg_initialize_employee_number_settings" AFTER INSERT ON "public"."companies" FOR EACH ROW EXECUTE FUNCTION "public"."initialize_employee_number_settings"();



CREATE OR REPLACE TRIGGER "trg_prepare_employee_number" BEFORE INSERT OR UPDATE ON "public"."employees" FOR EACH ROW EXECUTE FUNCTION "public"."prepare_employee_number"();



CREATE OR REPLACE TRIGGER "trg_prevent_employee_shift_overlap" BEFORE INSERT OR UPDATE OF "company_id", "employee_id", "date", "start_time", "end_time", "status" ON "public"."shifts" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_employee_shift_overlap"();



CREATE OR REPLACE TRIGGER "trg_prevent_finalized_invoice_content_change" BEFORE UPDATE ON "public"."invoices" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_finalized_invoice_content_change"();



CREATE OR REPLACE TRIGGER "trg_prevent_finalized_invoice_delete" BEFORE DELETE ON "public"."invoices" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_finalized_invoice_delete"();



CREATE OR REPLACE TRIGGER "trg_prevent_finalized_invoice_item_change" BEFORE INSERT OR DELETE OR UPDATE ON "public"."invoice_items" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_finalized_invoice_item_change"();



CREATE OR REPLACE TRIGGER "trg_prevent_invoice_document_snapshot_change" BEFORE UPDATE OF "document_snapshot", "status" ON "public"."invoices" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_invoice_document_snapshot_change"();



CREATE OR REPLACE TRIGGER "trg_require_invoice_document_snapshot_on_insert" BEFORE INSERT ON "public"."invoices" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_invoice_document_snapshot_change"();



CREATE OR REPLACE TRIGGER "trg_set_contract_updated_at" BEFORE UPDATE ON "public"."contracts" FOR EACH ROW EXECUTE FUNCTION "public"."set_contract_updated_at"();



CREATE OR REPLACE TRIGGER "trg_set_mailbox_connection_updated_at" BEFORE INSERT OR UPDATE ON "public"."mailbox_connections" FOR EACH ROW EXECUTE FUNCTION "public"."set_mailbox_connection_updated_at"();



CREATE OR REPLACE TRIGGER "workspace_addon_activations_set_audit" BEFORE INSERT OR UPDATE ON "public"."workspace_addon_activations" FOR EACH ROW EXECUTE FUNCTION "public"."set_workspace_addon_activation_audit"();



ALTER TABLE ONLY "public"."active_timers"
    ADD CONSTRAINT "active_timers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."active_timers"
    ADD CONSTRAINT "active_timers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."admin_accounts"
    ADD CONSTRAINT "admin_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."admin_audit_events"
    ADD CONSTRAINT "admin_audit_events_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."admin_audit_events"
    ADD CONSTRAINT "admin_audit_events_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_chats"
    ADD CONSTRAINT "ai_chats_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_chats"
    ADD CONSTRAINT "ai_chats_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_messages"
    ADD CONSTRAINT "ai_messages_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "public"."ai_chats"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."app_access"
    ADD CONSTRAINT "app_access_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."app_access"
    ADD CONSTRAINT "app_access_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."billing_customers"
    ADD CONSTRAINT "billing_customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."billing_customers"
    ADD CONSTRAINT "billing_customers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."billing_payments"
    ADD CONSTRAINT "billing_payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."billing_subscriptions"
    ADD CONSTRAINT "billing_subscriptions_billing_customer_id_fkey" FOREIGN KEY ("billing_customer_id") REFERENCES "public"."billing_customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."billing_subscriptions"
    ADD CONSTRAINT "billing_subscriptions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cash_book_entries"
    ADD CONSTRAINT "cash_book_entries_company_register_fkey" FOREIGN KEY ("company_id", "register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_entries"
    ADD CONSTRAINT "cash_book_entries_reversal_fkey" FOREIGN KEY ("company_id", "register_id", "reverses_entry_id") REFERENCES "public"."cash_book_entries"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_entries"
    ADD CONSTRAINT "cash_book_entries_transfer_fkey" FOREIGN KEY ("company_id", "transfer_id") REFERENCES "public"."cash_book_transfers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_period_closures"
    ADD CONSTRAINT "cash_book_period_closures_reconciliation_fkey" FOREIGN KEY ("company_id", "register_id", "reconciliation_id") REFERENCES "public"."cash_book_reconciliations"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_period_closures"
    ADD CONSTRAINT "cash_book_period_closures_register_fkey" FOREIGN KEY ("company_id", "register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_entry_fkey" FOREIGN KEY ("company_id", "register_id", "entry_id") REFERENCES "public"."cash_book_entries"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_receipt_attachments"
    ADD CONSTRAINT "cash_book_receipt_attachments_register_fkey" FOREIGN KEY ("company_id", "register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_receipt_details"
    ADD CONSTRAINT "cash_book_receipt_details_entry_fkey" FOREIGN KEY ("company_id", "register_id", "entry_id") REFERENCES "public"."cash_book_entries"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_receipt_details"
    ADD CONSTRAINT "cash_book_receipt_details_scope_fkey" FOREIGN KEY ("company_id", "register_id", "receipt_id") REFERENCES "public"."cash_book_receipt_attachments"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_receipt_details"
    ADD CONSTRAINT "cash_book_receipt_details_supersedes_fkey" FOREIGN KEY ("company_id", "register_id", "entry_id", "supersedes_receipt_id") REFERENCES "public"."cash_book_receipt_attachments"("company_id", "register_id", "entry_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_entry_fkey" FOREIGN KEY ("company_id", "register_id", "ledger_entry_id") REFERENCES "public"."cash_book_entries"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_reconciliation_fkey" FOREIGN KEY ("company_id", "register_id", "reconciliation_id") REFERENCES "public"."cash_book_reconciliations"("company_id", "register_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_reconciliation_adjustments"
    ADD CONSTRAINT "cash_book_reconciliation_adjustments_register_fkey" FOREIGN KEY ("company_id", "register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_reconciliations"
    ADD CONSTRAINT "cash_book_reconciliations_register_fkey" FOREIGN KEY ("company_id", "register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_registers"
    ADD CONSTRAINT "cash_book_registers_company_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_settings"
    ADD CONSTRAINT "cash_book_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_settings"
    ADD CONSTRAINT "cash_book_settings_default_register_fkey" FOREIGN KEY ("company_id", "default_register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_destination_register_fkey" FOREIGN KEY ("company_id", "destination_register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_incoming_entry_fkey" FOREIGN KEY ("company_id", "destination_register_id", "incoming_entry_id") REFERENCES "public"."cash_book_entries"("company_id", "register_id", "id") ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_outgoing_entry_fkey" FOREIGN KEY ("company_id", "source_register_id", "outgoing_entry_id") REFERENCES "public"."cash_book_entries"("company_id", "register_id", "id") ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_reversal_fkey" FOREIGN KEY ("company_id", "reversal_of_transfer_id") REFERENCES "public"."cash_book_transfers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."cash_book_transfers"
    ADD CONSTRAINT "cash_book_transfers_source_register_fkey" FOREIGN KEY ("company_id", "source_register_id") REFERENCES "public"."cash_book_registers"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."companies"
    ADD CONSTRAINT "companies_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."contract_versions"
    ADD CONSTRAINT "contract_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."contract_versions"
    ADD CONSTRAINT "contract_versions_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."contract_versions"
    ADD CONSTRAINT "contract_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."contracts"
    ADD CONSTRAINT "contracts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."contracts"
    ADD CONSTRAINT "contracts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."contracts"
    ADD CONSTRAINT "contracts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_document_requirements"
    ADD CONSTRAINT "employee_document_requirements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_document_requirements"
    ADD CONSTRAINT "employee_document_requirements_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."employee_document_requirements"
    ADD CONSTRAINT "employee_document_requirements_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_document_settings"
    ADD CONSTRAINT "employee_document_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_document_settings"
    ADD CONSTRAINT "employee_document_settings_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_document_settings"
    ADD CONSTRAINT "employee_document_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "public"."employee_document_requirements"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."employee_number_settings"
    ADD CONSTRAINT "employee_number_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_weekly_schedules"
    ADD CONSTRAINT "employee_weekly_schedules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_weekly_schedules"
    ADD CONSTRAINT "employee_weekly_schedules_employee_company_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "public"."employees"("company_id", "id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_weekly_schedules"
    ADD CONSTRAINT "employee_weekly_schedules_location_company_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "public"."locations"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."incomes"
    ADD CONSTRAINT "incomes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."incomes"
    ADD CONSTRAINT "incomes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."incomes"
    ADD CONSTRAINT "incomes_company_invoice_fkey" FOREIGN KEY ("company_id", "invoice_id") REFERENCES "public"."invoices"("company_id", "id");



ALTER TABLE ONLY "public"."incomes"
    ADD CONSTRAINT "incomes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."incomes"
    ADD CONSTRAINT "incomes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."incoming_einvoice_documents"
    ADD CONSTRAINT "incoming_einvoice_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."incoming_einvoice_documents"
    ADD CONSTRAINT "incoming_einvoice_documents_duplicate_workspace_fk" FOREIGN KEY ("company_id", "duplicate_of") REFERENCES "public"."incoming_einvoice_documents"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."incoming_einvoice_documents"
    ADD CONSTRAINT "incoming_einvoice_documents_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."incoming_order_alert_events"
    ADD CONSTRAINT "incoming_order_alert_events_acknowledged_by_fkey" FOREIGN KEY ("acknowledged_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."incoming_order_alert_events"
    ADD CONSTRAINT "incoming_order_alert_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."incoming_order_alert_events"
    ADD CONSTRAINT "incoming_order_alert_events_notified_device_id_fkey" FOREIGN KEY ("notified_device_id") REFERENCES "public"."order_notification_devices"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."invoice_items"
    ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invoice_number_settings"
    ADD CONSTRAINT "invoice_number_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invoice_number_settings"
    ADD CONSTRAINT "invoice_number_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."invoice_payments"
    ADD CONSTRAINT "invoice_payments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invoice_payments"
    ADD CONSTRAINT "invoice_payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_company_contract_fkey" FOREIGN KEY ("company_id", "contract_id") REFERENCES "public"."contracts"("company_id", "id");



ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_preceding_invoice_workspace_fkey" FOREIGN KEY ("company_id", "preceding_invoice_id") REFERENCES "public"."invoices"("company_id", "id") ON DELETE RESTRICT NOT VALID;



ALTER TABLE ONLY "public"."issued_invoice_artifacts"
    ADD CONSTRAINT "issued_invoice_artifacts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."issued_invoice_artifacts"
    ADD CONSTRAINT "issued_invoice_artifacts_invoice_workspace_fk" FOREIGN KEY ("company_id", "invoice_id") REFERENCES "public"."invoices"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."location_operating_hours"
    ADD CONSTRAINT "location_operating_hours_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_operating_hours"
    ADD CONSTRAINT "location_operating_hours_location_company_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "public"."locations"("company_id", "id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."locations"
    ADD CONSTRAINT "locations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mailbox_connections"
    ADD CONSTRAINT "mailbox_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_read_states"
    ADD CONSTRAINT "notification_read_states_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notification_read_states"
    ADD CONSTRAINT "notification_read_states_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_notification_devices"
    ADD CONSTRAINT "order_notification_devices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_notification_devices"
    ADD CONSTRAINT "order_notification_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_notification_settings"
    ADD CONSTRAINT "order_notification_settings_active_device_fkey" FOREIGN KEY ("company_id", "active_device_id") REFERENCES "public"."order_notification_devices"("company_id", "id") ON DELETE SET NULL ("active_device_id");



ALTER TABLE ONLY "public"."order_notification_settings"
    ADD CONSTRAINT "order_notification_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_notification_settings"
    ADD CONSTRAINT "order_notification_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."product_categories"
    ADD CONSTRAINT "product_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product_channel_preferences"
    ADD CONSTRAINT "product_channel_preferences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product_channel_preferences"
    ADD CONSTRAINT "product_channel_preferences_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product_syncs"
    ADD CONSTRAINT "product_syncs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product_syncs"
    ADD CONSTRAINT "product_syncs_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."store_integrations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."product_syncs"
    ADD CONSTRAINT "product_syncs_integration_connection_id_fkey" FOREIGN KEY ("integration_connection_id") REFERENCES "public"."store_integrations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."product_syncs"
    ADD CONSTRAINT "product_syncs_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "public"."employees"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shifts"
    ADD CONSTRAINT "shifts_company_id_location_id_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "public"."locations"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_company_id_product_id_fkey" FOREIGN KEY ("company_id", "product_id") REFERENCES "public"."products"("company_id", "id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_linked_expense_id_fkey" FOREIGN KEY ("linked_expense_id") REFERENCES "public"."expenses"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."store_integrations"
    ADD CONSTRAINT "store_integrations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."time_entries"
    ADD CONSTRAINT "time_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."time_entries"
    ADD CONSTRAINT "time_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."upgrade_requests"
    ADD CONSTRAINT "upgrade_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."upgrade_requests"
    ADD CONSTRAINT "upgrade_requests_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."upgrade_requests"
    ADD CONSTRAINT "upgrade_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_activity"
    ADD CONSTRAINT "user_activity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."user_subscriptions"
    ADD CONSTRAINT "user_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."whatsapp_business_numbers"
    ADD CONSTRAINT "whatsapp_business_numbers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."whatsapp_business_numbers"
    ADD CONSTRAINT "whatsapp_business_numbers_store_integration_id_fkey" FOREIGN KEY ("store_integration_id") REFERENCES "public"."store_integrations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."whatsapp_connections"
    ADD CONSTRAINT "whatsapp_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."whatsapp_webhook_events"
    ADD CONSTRAINT "whatsapp_webhook_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."whatsapp_webhook_events"
    ADD CONSTRAINT "whatsapp_webhook_events_store_integration_id_fkey" FOREIGN KEY ("store_integration_id") REFERENCES "public"."store_integrations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."woocommerce_connections"
    ADD CONSTRAINT "woocommerce_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_addon_activations"
    ADD CONSTRAINT "workspace_addon_activations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_addon_activations"
    ADD CONSTRAINT "workspace_addon_activations_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."workspace_addon_entitlement_selection_state"
    ADD CONSTRAINT "workspace_addon_entitlement_selection_state_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_addon_entitlement_selections"
    ADD CONSTRAINT "workspace_addon_entitlement_selections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_addon_entitlement_selections"
    ADD CONSTRAINT "workspace_addon_entitlement_selections_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



CREATE POLICY "Admins can view own admin row" ON "public"."admin_accounts" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Authenticated users can view exchange rates" ON "public"."exchange_rates" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Owners can delete clients" ON "public"."clients" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "clients"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can delete invoice items" ON "public"."invoice_items" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM ("public"."invoices" "i"
     JOIN "public"."companies" "c" ON (("c"."id" = "i"."company_id")))
  WHERE (("i"."id" = "invoice_items"."invoice_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can delete invoices" ON "public"."invoices" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoices"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can insert clients" ON "public"."clients" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "clients"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can insert invoice items" ON "public"."invoice_items" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."invoices" "i"
     JOIN "public"."companies" "c" ON (("c"."id" = "i"."company_id")))
  WHERE (("i"."id" = "invoice_items"."invoice_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can insert invoices" ON "public"."invoices" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoices"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can manage own store integrations" ON "public"."store_integrations" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "store_integrations"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "store_integrations"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can update clients" ON "public"."clients" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "clients"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "clients"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can update invoice items" ON "public"."invoice_items" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM ("public"."invoices" "i"
     JOIN "public"."companies" "c" ON (("c"."id" = "i"."company_id")))
  WHERE (("i"."id" = "invoice_items"."invoice_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."invoices" "i"
     JOIN "public"."companies" "c" ON (("c"."id" = "i"."company_id")))
  WHERE (("i"."id" = "invoice_items"."invoice_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can update invoices" ON "public"."invoices" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoices"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoices"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can view clients" ON "public"."clients" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "clients"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can view invoice items" ON "public"."invoice_items" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM ("public"."invoices" "i"
     JOIN "public"."companies" "c" ON (("c"."id" = "i"."company_id")))
  WHERE (("i"."id" = "invoice_items"."invoice_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners can view invoices" ON "public"."invoices" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoices"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners create employee number settings" ON "public"."employee_number_settings" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners delete mailbox connections" ON "public"."mailbox_connections" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "mailbox_connections"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners insert mailbox connections" ON "public"."mailbox_connections" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "mailbox_connections"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners manage employee weekly schedules" ON "public"."employee_weekly_schedules" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_weekly_schedules"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_weekly_schedules"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners manage employees" ON "public"."employees" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employees"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employees"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners manage location operating hours" ON "public"."location_operating_hours" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "location_operating_hours"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "location_operating_hours"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners manage locations" ON "public"."locations" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "locations"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "locations"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners manage products" ON "public"."products" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "products"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "products"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners manage shifts" ON "public"."shifts" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "shifts"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "shifts"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners select mailbox connections" ON "public"."mailbox_connections" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "mailbox_connections"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners update employee number settings" ON "public"."employee_number_settings" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners update mailbox connections" ON "public"."mailbox_connections" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "mailbox_connections"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "mailbox_connections"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners view employee number settings" ON "public"."employee_number_settings" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Owners view stock movements" ON "public"."stock_movements" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "stock_movements"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can delete own active timers" ON "public"."active_timers" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "active_timers"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can delete own companies" ON "public"."companies" FOR DELETE USING (("auth"."uid"() = "owner_id"));



CREATE POLICY "Users can delete own expenses" ON "public"."expenses" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "expenses"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can delete own incomes" ON "public"."incomes" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "incomes"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can delete own time entries" ON "public"."time_entries" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "time_entries"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can insert own active timers" ON "public"."active_timers" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "active_timers"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can insert own companies" ON "public"."companies" FOR INSERT WITH CHECK (("auth"."uid"() = "owner_id"));



CREATE POLICY "Users can insert own expenses" ON "public"."expenses" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "expenses"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can insert own incomes" ON "public"."incomes" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "incomes"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can insert own profile" ON "public"."profiles" FOR INSERT WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Users can insert own time entries" ON "public"."time_entries" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "time_entries"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can insert profile" ON "public"."profiles" FOR INSERT WITH CHECK (("id" = "auth"."uid"()));



CREATE POLICY "Users can select profile" ON "public"."profiles" FOR SELECT USING (("id" = "auth"."uid"()));



CREATE POLICY "Users can update own active timers" ON "public"."active_timers" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "active_timers"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "active_timers"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can update own companies" ON "public"."companies" FOR UPDATE USING (("auth"."uid"() = "owner_id"));



CREATE POLICY "Users can update own expenses" ON "public"."expenses" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "expenses"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can update own incomes" ON "public"."incomes" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "incomes"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can update own profile" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id"));



CREATE POLICY "Users can update own time entries" ON "public"."time_entries" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "time_entries"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can update profile" ON "public"."profiles" FOR UPDATE USING (("id" = "auth"."uid"()));



CREATE POLICY "Users can view app access for own companies" ON "public"."app_access" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "app_access"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can view own active timers" ON "public"."active_timers" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "active_timers"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can view own companies" ON "public"."companies" FOR SELECT USING (("auth"."uid"() = "owner_id"));



CREATE POLICY "Users can view own expenses" ON "public"."expenses" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "expenses"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can view own incomes" ON "public"."incomes" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "incomes"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can view own profile" ON "public"."profiles" FOR SELECT USING (("auth"."uid"() = "id"));



CREATE POLICY "Users can view own subscription" ON "public"."user_subscriptions" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own time entries" ON "public"."time_entries" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "time_entries"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "Users can view own upgrade requests" ON "public"."upgrade_requests" FOR SELECT USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."active_timers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."admin_accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."admin_audit_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "admin_audit_events_admin_select" ON "public"."admin_audit_events" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."admin_accounts" "aa"
  WHERE ("aa"."user_id" = "auth"."uid"()))));



ALTER TABLE "public"."ai_chats" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_messages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."app_access" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."billing_customers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "billing_customers_owner_select" ON "public"."billing_customers" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "billing_customers"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."billing_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."billing_payments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "billing_payments_owner_select" ON "public"."billing_payments" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "billing_payments"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."billing_subscriptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "billing_subscriptions_owner_select" ON "public"."billing_subscriptions" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "billing_subscriptions"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."cash_book_entries" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_entries_owner_read" ON "public"."cash_book_entries" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_period_closures" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_period_closures_owner_read" ON "public"."cash_book_period_closures" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_receipt_attachments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_receipt_attachments_owner_read" ON "public"."cash_book_receipt_attachments" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_receipt_details" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_receipt_details_owner_read" ON "public"."cash_book_receipt_details" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_reconciliation_adjustments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_reconciliation_adjustments_owner_read" ON "public"."cash_book_reconciliation_adjustments" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_reconciliations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_reconciliations_owner_read" ON "public"."cash_book_reconciliations" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_registers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_registers_owner_read" ON "public"."cash_book_registers" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."cash_book_settings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_settings_owner_read" ON "public"."cash_book_settings" FOR SELECT TO "authenticated" USING ("public"."cash_book_settings_access_v1"("company_id", false));



ALTER TABLE "public"."cash_book_transfers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cash_book_transfers_owner_read" ON "public"."cash_book_transfers" FOR SELECT TO "authenticated" USING ("public"."cash_book_can_read_v1"("company_id"));



ALTER TABLE "public"."clients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."companies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."contract_versions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contract_versions_owner_insert" ON "public"."contract_versions" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "contract_versions"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "contract_versions_owner_select" ON "public"."contract_versions" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "contract_versions"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."contracts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contracts_owner_insert" ON "public"."contracts" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "contracts"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "contracts_owner_select" ON "public"."contracts" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "contracts"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "contracts_owner_update" ON "public"."contracts" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "contracts"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "contracts"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."employee_document_requirements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_document_requirements_owner_all" ON "public"."employee_document_requirements" TO "authenticated" USING (((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_document_requirements"."company_id") AND ("c"."owner_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."employees" "e"
  WHERE (("e"."id" = "employee_document_requirements"."employee_id") AND ("e"."company_id" = "employee_document_requirements"."company_id")))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_document_requirements"."company_id") AND ("c"."owner_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."employees" "e"
  WHERE (("e"."id" = "employee_document_requirements"."employee_id") AND ("e"."company_id" = "employee_document_requirements"."company_id"))))));



ALTER TABLE "public"."employee_document_settings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_document_settings_owner_all" ON "public"."employee_document_settings" TO "authenticated" USING (((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_document_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."employees" "e"
  WHERE (("e"."id" = "employee_document_settings"."employee_id") AND ("e"."company_id" = "employee_document_settings"."company_id")))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_document_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."employees" "e"
  WHERE (("e"."id" = "employee_document_settings"."employee_id") AND ("e"."company_id" = "employee_document_settings"."company_id"))))));



ALTER TABLE "public"."employee_documents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_documents_owner_all" ON "public"."employee_documents" TO "authenticated" USING (((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_documents"."company_id") AND ("c"."owner_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."employees" "e"
  WHERE (("e"."id" = "employee_documents"."employee_id") AND ("e"."company_id" = "employee_documents"."company_id")))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "employee_documents"."company_id") AND ("c"."owner_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."employees" "e"
  WHERE (("e"."id" = "employee_documents"."employee_id") AND ("e"."company_id" = "employee_documents"."company_id"))))));



ALTER TABLE "public"."employee_number_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_weekly_schedules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employees" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employees_owner" ON "public"."employees" USING ("public"."owns_company"("company_id")) WITH CHECK ("public"."owns_company"("company_id"));



ALTER TABLE "public"."exchange_rates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."expenses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."incomes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."incoming_einvoice_documents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "incoming_einvoice_documents_owner_read" ON "public"."incoming_einvoice_documents" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "incoming_einvoice_documents"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."incoming_order_alert_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."invoice_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."invoice_number_settings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "invoice_number_settings_owner_insert" ON "public"."invoice_number_settings" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoice_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "invoice_number_settings_owner_select" ON "public"."invoice_number_settings" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoice_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "invoice_number_settings_owner_update" ON "public"."invoice_number_settings" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoice_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoice_number_settings"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."invoice_payments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "invoice_payments_owner_access" ON "public"."invoice_payments" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoice_payments"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "invoice_payments"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."invoices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."issued_invoice_artifacts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "issued_invoice_artifacts_owner_read" ON "public"."issued_invoice_artifacts" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "issued_invoice_artifacts"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."location_operating_hours" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."locations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "locations_owner" ON "public"."locations" USING ("public"."owns_company"("company_id")) WITH CHECK ("public"."owns_company"("company_id"));



ALTER TABLE "public"."mailbox_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notification_read_states" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "notification_read_states_owner_access" ON "public"."notification_read_states" TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "notification_read_states"."company_id") AND ("c"."owner_id" = "auth"."uid"())))))) WITH CHECK ((("user_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "notification_read_states"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))));



ALTER TABLE "public"."order_notification_devices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."order_notification_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."product_categories" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "product_categories_owner_all" ON "public"."product_categories" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_categories"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_categories"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."product_channel_preferences" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "product_channel_preferences_owner_insert" ON "public"."product_channel_preferences" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_channel_preferences"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "product_channel_preferences_owner_select" ON "public"."product_channel_preferences" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_channel_preferences"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



CREATE POLICY "product_channel_preferences_owner_update" ON "public"."product_channel_preferences" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_channel_preferences"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_channel_preferences"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."product_syncs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "product_syncs_owner_select" ON "public"."product_syncs" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "product_syncs"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."products" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "products_owner" ON "public"."products" USING ("public"."owns_company"("company_id")) WITH CHECK ("public"."owns_company"("company_id"));



ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shifts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "shifts_owner" ON "public"."shifts" USING ("public"."owns_company"("company_id")) WITH CHECK ("public"."owns_company"("company_id"));



ALTER TABLE "public"."stock_movements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_owner" ON "public"."stock_movements" FOR SELECT USING ("public"."owns_company"("company_id"));



ALTER TABLE "public"."store_integrations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "store_integrations_owner_select" ON "public"."store_integrations" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "store_integrations"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."time_entries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."upgrade_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_activity" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."whatsapp_business_numbers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "whatsapp_business_numbers_owner_select" ON "public"."whatsapp_business_numbers" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "whatsapp_business_numbers"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."whatsapp_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."whatsapp_webhook_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "whatsapp_webhook_events_owner_select" ON "public"."whatsapp_webhook_events" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "whatsapp_webhook_events"."company_id") AND ("c"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."woocommerce_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_addon_activations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "workspace_addon_activations_owner_insert" ON "public"."workspace_addon_activations" FOR INSERT TO "authenticated" WITH CHECK ((("updated_by" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "workspace_addon_activations"."company_id") AND ("c"."owner_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "workspace_addon_activations_owner_select" ON "public"."workspace_addon_activations" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "workspace_addon_activations"."company_id") AND ("c"."owner_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "workspace_addon_activations_owner_update" ON "public"."workspace_addon_activations" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "workspace_addon_activations"."company_id") AND ("c"."owner_id" = ( SELECT "auth"."uid"() AS "uid")))))) WITH CHECK ((("updated_by" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "workspace_addon_activations"."company_id") AND ("c"."owner_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."workspace_addon_entitlement_selection_state" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "workspace_addon_entitlement_selection_state_owner_select" ON "public"."workspace_addon_entitlement_selection_state" FOR SELECT TO "authenticated" USING (("owner_id" = "auth"."uid"()));



ALTER TABLE "public"."workspace_addon_entitlement_selections" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "workspace_addon_entitlement_selections_owner_select" ON "public"."workspace_addon_entitlement_selections" FOR SELECT TO "authenticated" USING ((("owner_id" = "auth"."uid"()) AND (EXISTS ( SELECT 1
   FROM "public"."companies" "c"
  WHERE (("c"."id" = "workspace_addon_entitlement_selections"."company_id") AND ("c"."owner_id" = "auth"."uid"()))))));



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."activate_mailbox_connection_limited"("p_company_id" "uuid", "p_connection_id" "uuid", "p_max_connections" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."activate_mailbox_connection_limited"("p_company_id" "uuid", "p_connection_id" "uuid", "p_max_connections" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."apply_billing_subscription_event_v1"("p_company_id" "uuid", "p_provider" "text", "p_provider_subscription_id" "text", "p_billing_customer_id" "uuid", "p_provider_price_id" "text", "p_plan" "text", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_provider_event_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."apply_billing_subscription_event_v1"("p_company_id" "uuid", "p_provider" "text", "p_provider_subscription_id" "text", "p_billing_customer_id" "uuid", "p_provider_price_id" "text", "p_plan" "text", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_provider_event_at" timestamp with time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."apply_billing_subscription_to_app_access"() TO "anon";
GRANT ALL ON FUNCTION "public"."apply_billing_subscription_to_app_access"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."apply_billing_subscription_to_app_access"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_adjust_reconciliation_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_reconciliation_id" "uuid", "p_adjustment_date" "date", "p_description" "text", "p_reason" "text", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_adjust_reconciliation_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_reconciliation_id" "uuid", "p_adjustment_date" "date", "p_description" "text", "p_reason" "text", "p_idempotency_key" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_adjust_reconciliation_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_reconciliation_id" "uuid", "p_adjustment_date" "date", "p_description" "text", "p_reason" "text", "p_idempotency_key" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_assert_access"("p_company_id" "uuid", "p_require_enabled" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_assert_access"("p_company_id" "uuid", "p_require_enabled" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_assert_nonnegative"("p_company_id" "uuid", "p_register_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_assert_nonnegative"("p_company_id" "uuid", "p_register_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_attach_receipt_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_attach_receipt_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_attach_receipt_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_attach_receipt_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text", "p_receipt_date" "date", "p_external_receipt_number" "text", "p_receipt_description" "text", "p_supersedes_receipt_id" "uuid", "p_change_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_attach_receipt_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text", "p_receipt_date" "date", "p_external_receipt_number" "text", "p_receipt_description" "text", "p_supersedes_receipt_id" "uuid", "p_change_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_attach_receipt_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_id" "uuid", "p_storage_path" "text", "p_original_filename" "text", "p_content_type" "text", "p_size_bytes" bigint, "p_idempotency_key" "text", "p_receipt_date" "date", "p_external_receipt_number" "text", "p_receipt_description" "text", "p_supersedes_receipt_id" "uuid", "p_change_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_can_read_v1"("p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_can_read_v1"("p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_can_read_v1"("p_company_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_close_period_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_closed_through_date" "date", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_close_period_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_closed_through_date" "date", "p_idempotency_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_close_period_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_period_type" "text", "p_period_start" "date", "p_period_end" "date", "p_reconciliation_id" "uuid", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_close_period_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_period_type" "text", "p_period_start" "date", "p_period_end" "date", "p_reconciliation_id" "uuid", "p_idempotency_key" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_close_period_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_period_type" "text", "p_period_start" "date", "p_period_end" "date", "p_reconciliation_id" "uuid", "p_idempotency_key" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_correct_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_correct_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_correct_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_correct_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_correct_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_correct_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_original_entry_id" "uuid", "p_correction_date" "date", "p_replacement_kind" "text", "p_replacement_amount_minor" bigint, "p_replacement_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_correction_reason" "text", "p_idempotency_key" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_create_register_details_v1"("p_company_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_create_register_details_v1"("p_company_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_create_register_details_v1"("p_company_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_create_register_v1"("p_company_id" "uuid", "p_name" "text", "p_currency" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_create_register_v1"("p_company_id" "uuid", "p_name" "text", "p_currency" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_create_register_v1"("p_company_id" "uuid", "p_name" "text", "p_currency" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_get_register_balances_v1"("p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_get_register_balances_v1"("p_company_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_get_register_balances_v1"("p_company_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_guard_entry_append_only"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_guard_entry_append_only"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_guard_history_immutable"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_guard_history_immutable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_guard_receipt_details_immutable"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_guard_receipt_details_immutable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_guard_receipt_immutable"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_guard_receipt_immutable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_guard_register_identity"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_guard_register_identity"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_guard_transfer_append_only"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_guard_transfer_append_only"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_post_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_post_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_post_entry_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_post_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_post_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_post_entry_v2"("p_company_id" "uuid", "p_register_id" "uuid", "p_entry_kind" "text", "p_entry_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_number" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_opening_confirmed" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_reconcile_denominations_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_denomination_snapshot" "jsonb", "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_reconcile_denominations_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_denomination_snapshot" "jsonb", "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_reconcile_denominations_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_denomination_snapshot" "jsonb", "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_reconcile_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_reconcile_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_reconcile_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_count_date" "date", "p_counted_balance_minor" bigint, "p_notes" "text", "p_discrepancy_reason" "text", "p_idempotency_key" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_require_opening_first"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_require_opening_first"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_save_settings_v1"("p_company_id" "uuid", "p_default_register_id" "uuid", "p_default_reporting_period" "text", "p_receipt_number_prefix" "text", "p_receipt_number_width" smallint, "p_print_density" "text", "p_csv_format" "text", "p_reconciliation_input" "text", "p_fiscal_year_start_month" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_save_settings_v1"("p_company_id" "uuid", "p_default_register_id" "uuid", "p_default_reporting_period" "text", "p_receipt_number_prefix" "text", "p_receipt_number_width" smallint, "p_print_density" "text", "p_csv_format" "text", "p_reconciliation_input" "text", "p_fiscal_year_start_month" smallint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_save_settings_v1"("p_company_id" "uuid", "p_default_register_id" "uuid", "p_default_reporting_period" "text", "p_receipt_number_prefix" "text", "p_receipt_number_width" smallint, "p_print_density" "text", "p_csv_format" "text", "p_reconciliation_input" "text", "p_fiscal_year_start_month" smallint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_set_register_active_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_active" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_set_register_active_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_active" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_set_register_active_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_active" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_settings_access_v1"("p_company_id" "uuid", "p_require_enabled" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_settings_access_v1"("p_company_id" "uuid", "p_require_enabled" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."cash_book_settings_access_v1"("p_company_id" "uuid", "p_require_enabled" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_settings_audit_v1"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_settings_audit_v1"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."cash_book_transfer_between_registers_v1"("p_company_id" "uuid", "p_source_register_id" "uuid", "p_destination_register_id" "uuid", "p_transfer_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_reversal_of_transfer_id" "uuid", "p_correction_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_transfer_between_registers_v1"("p_company_id" "uuid", "p_source_register_id" "uuid", "p_destination_register_id" "uuid", "p_transfer_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_reversal_of_transfer_id" "uuid", "p_correction_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_transfer_between_registers_v1"("p_company_id" "uuid", "p_source_register_id" "uuid", "p_destination_register_id" "uuid", "p_transfer_date" "date", "p_amount_minor" bigint, "p_description" "text", "p_receipt_reference" "text", "p_idempotency_key" "text", "p_reversal_of_transfer_id" "uuid", "p_correction_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_update_register_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_update_register_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cash_book_update_register_v1"("p_company_id" "uuid", "p_register_id" "uuid", "p_name" "text", "p_description" "text", "p_currency" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cash_book_validate_entry_date"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cash_book_validate_entry_date"() TO "service_role";



GRANT ALL ON FUNCTION "public"."company_has_unlimited_clients"("p_company_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."company_has_unlimited_clients"("p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."company_has_unlimited_clients"("p_company_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."time_entries" TO "anon";
GRANT ALL ON TABLE "public"."time_entries" TO "authenticated";
GRANT ALL ON TABLE "public"."time_entries" TO "service_role";



GRANT ALL ON FUNCTION "public"."complete_active_timer"("p_timer_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."complete_active_timer"("p_timer_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."complete_active_timer"("p_timer_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_mailbox_connection_limited"("p_company_id" "uuid", "p_max_connections" integer, "p_provider" "text", "p_account_email" "text", "p_display_name" "text", "p_provider_account_id" "text", "p_access_token_encrypted" "text", "p_refresh_token_encrypted" "text", "p_access_token_expires_at" timestamp with time zone, "p_granted_scopes" "text"[], "p_credentials_encrypted" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_mailbox_connection_limited"("p_company_id" "uuid", "p_max_connections" integer, "p_provider" "text", "p_account_email" "text", "p_display_name" "text", "p_provider_account_id" "text", "p_access_token_encrypted" "text", "p_refresh_token_encrypted" "text", "p_access_token_expires_at" timestamp with time zone, "p_granted_scopes" "text"[], "p_credentials_encrypted" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_active_timer_limit"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_active_timer_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_active_timer_limit"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_free_client_monthly_limit"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_free_client_monthly_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_free_client_monthly_limit"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_invoice_contract_scope"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_invoice_contract_scope"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_invoice_contract_scope"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_max_7_active_timers"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_max_7_active_timers"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_max_7_active_timers"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enforce_workspace_entitlement_limit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_workspace_entitlement_limit"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_workspace_entitlement_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_workspace_entitlement_limit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_standard_addon_activation_limit_v1"("p_owner_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_standard_addon_activation_limit_v1"("p_owner_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."guard_contract_finalized_immutability"() TO "anon";
GRANT ALL ON FUNCTION "public"."guard_contract_finalized_immutability"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."guard_contract_finalized_immutability"() TO "service_role";



GRANT ALL ON FUNCTION "public"."guard_contract_version_immutability"() TO "anon";
GRANT ALL ON FUNCTION "public"."guard_contract_version_immutability"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."guard_contract_version_immutability"() TO "service_role";



GRANT ALL ON FUNCTION "public"."guard_employee_number_settings_counter"() TO "anon";
GRANT ALL ON FUNCTION "public"."guard_employee_number_settings_counter"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."guard_employee_number_settings_counter"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."initialize_employee_number_settings"() TO "anon";
GRANT ALL ON FUNCTION "public"."initialize_employee_number_settings"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."initialize_employee_number_settings"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_current_user_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_current_user_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_current_user_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."lock_account_addon_entitlement_v1"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."lock_account_addon_entitlement_v1"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."owns_company"("p_company_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."owns_company"("p_company_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."owns_company"("p_company_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."owns_company"("p_company_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."active_timers" TO "anon";
GRANT ALL ON TABLE "public"."active_timers" TO "authenticated";
GRANT ALL ON TABLE "public"."active_timers" TO "service_role";



GRANT ALL ON FUNCTION "public"."pause_active_timer"("p_timer_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."pause_active_timer"("p_timer_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pause_active_timer"("p_timer_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."prepare_employee_number"() TO "anon";
GRANT ALL ON FUNCTION "public"."prepare_employee_number"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prepare_employee_number"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_employee_shift_overlap"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_employee_shift_overlap"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_employee_shift_overlap"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_content_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_content_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_content_change"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_delete"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_delete"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_delete"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_item_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_item_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_finalized_invoice_item_change"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_invoice_document_snapshot_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_invoice_document_snapshot_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_invoice_document_snapshot_change"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_leonety_user_activity"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_leonety_user_activity"("p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_paid_invoice_income"("p_invoice_id" "uuid", "p_title" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_paid_invoice_income"("p_invoice_id" "uuid", "p_title" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."record_paid_invoice_income"("p_invoice_id" "uuid", "p_title" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_paid_invoice_income"("p_invoice_id" "uuid", "p_title" "text") TO "service_role";



GRANT ALL ON TABLE "public"."stock_movements" TO "anon";
GRANT ALL ON TABLE "public"."stock_movements" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_movements" TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_stock_movement"("p_company_id" "uuid", "p_product_id" "uuid", "p_type" "text", "p_quantity" numeric, "p_reason" "text", "p_reference" "text", "p_notes" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_stock_movement"("p_company_id" "uuid", "p_product_id" "uuid", "p_type" "text", "p_quantity" numeric, "p_reason" "text", "p_reference" "text", "p_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."record_stock_movement"("p_company_id" "uuid", "p_product_id" "uuid", "p_type" "text", "p_quantity" numeric, "p_reason" "text", "p_reference" "text", "p_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_stock_movement"("p_company_id" "uuid", "p_product_id" "uuid", "p_type" "text", "p_quantity" numeric, "p_reason" "text", "p_reference" "text", "p_notes" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."reject_issued_invoice_artifact_mutation"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reject_issued_invoice_artifact_mutation"() TO "service_role";



GRANT ALL ON FUNCTION "public"."resume_active_timer"("p_timer_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."resume_active_timer"("p_timer_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."resume_active_timer"("p_timer_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_contract_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_contract_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_contract_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_mailbox_connection_updated_at"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_mailbox_connection_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_workspace_addon_activation_audit"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."set_workspace_addon_activation_with_limit_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_company_id" "uuid", "p_addon_id" "text", "p_enabled" boolean, "p_activation_limit" integer, "p_registered_addon_ids" "text"[], "p_standard_addon_ids" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_workspace_addon_activation_with_limit_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_company_id" "uuid", "p_addon_id" "text", "p_enabled" boolean, "p_activation_limit" integer, "p_registered_addon_ids" "text"[], "p_standard_addon_ids" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_workspace_addon_entitlement_selection_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_standard_addon_ids" "text"[], "p_selected" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_workspace_addon_entitlement_selection_v1"("p_owner_id" "uuid", "p_actor_id" "uuid", "p_standard_addon_ids" "text"[], "p_selected" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."start_active_timer"("company_uuid" "uuid", "timer_description" "text", "timer_started_at" timestamp with time zone) TO "anon";
GRANT ALL ON FUNCTION "public"."start_active_timer"("company_uuid" "uuid", "timer_description" "text", "timer_started_at" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."start_active_timer"("company_uuid" "uuid", "timer_description" "text", "timer_started_at" timestamp with time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."stop_active_timer"("p_timer_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."stop_active_timer"("p_timer_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."stop_active_timer"("p_timer_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."admin_accounts" TO "service_role";



GRANT ALL ON TABLE "public"."admin_audit_events" TO "service_role";



GRANT ALL ON TABLE "public"."ai_chats" TO "anon";
GRANT ALL ON TABLE "public"."ai_chats" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_chats" TO "service_role";



GRANT ALL ON TABLE "public"."ai_messages" TO "anon";
GRANT ALL ON TABLE "public"."ai_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_messages" TO "service_role";



GRANT ALL ON TABLE "public"."app_access" TO "anon";
GRANT ALL ON TABLE "public"."app_access" TO "authenticated";
GRANT ALL ON TABLE "public"."app_access" TO "service_role";



GRANT ALL ON TABLE "public"."billing_customers" TO "anon";
GRANT ALL ON TABLE "public"."billing_customers" TO "authenticated";
GRANT ALL ON TABLE "public"."billing_customers" TO "service_role";



GRANT ALL ON TABLE "public"."billing_events" TO "anon";
GRANT ALL ON TABLE "public"."billing_events" TO "authenticated";
GRANT ALL ON TABLE "public"."billing_events" TO "service_role";



GRANT ALL ON TABLE "public"."billing_payments" TO "anon";
GRANT ALL ON TABLE "public"."billing_payments" TO "authenticated";
GRANT ALL ON TABLE "public"."billing_payments" TO "service_role";



GRANT ALL ON TABLE "public"."billing_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."billing_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."billing_subscriptions" TO "service_role";



GRANT SELECT ON TABLE "public"."cash_book_entries" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_period_closures" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_receipt_attachments" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_receipt_details" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_reconciliation_adjustments" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_reconciliations" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_registers" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_settings" TO "authenticated";



GRANT SELECT ON TABLE "public"."cash_book_transfers" TO "authenticated";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."cash_book_transfers" TO "service_role";



GRANT ALL ON TABLE "public"."clients" TO "anon";
GRANT ALL ON TABLE "public"."clients" TO "authenticated";
GRANT ALL ON TABLE "public"."clients" TO "service_role";



GRANT ALL ON TABLE "public"."companies" TO "anon";
GRANT ALL ON TABLE "public"."companies" TO "authenticated";
GRANT ALL ON TABLE "public"."companies" TO "service_role";



GRANT ALL ON TABLE "public"."company_effective_access" TO "anon";
GRANT ALL ON TABLE "public"."company_effective_access" TO "authenticated";
GRANT ALL ON TABLE "public"."company_effective_access" TO "service_role";



GRANT ALL ON TABLE "public"."contract_versions" TO "anon";
GRANT ALL ON TABLE "public"."contract_versions" TO "authenticated";
GRANT ALL ON TABLE "public"."contract_versions" TO "service_role";



GRANT ALL ON TABLE "public"."contracts" TO "anon";
GRANT ALL ON TABLE "public"."contracts" TO "authenticated";
GRANT ALL ON TABLE "public"."contracts" TO "service_role";



GRANT ALL ON TABLE "public"."employee_document_requirements" TO "anon";
GRANT ALL ON TABLE "public"."employee_document_requirements" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_document_requirements" TO "service_role";



GRANT ALL ON TABLE "public"."employee_document_settings" TO "anon";
GRANT ALL ON TABLE "public"."employee_document_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_document_settings" TO "service_role";



GRANT ALL ON TABLE "public"."employee_documents" TO "anon";
GRANT ALL ON TABLE "public"."employee_documents" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_documents" TO "service_role";



GRANT ALL ON TABLE "public"."employee_number_settings" TO "anon";
GRANT ALL ON TABLE "public"."employee_number_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_number_settings" TO "service_role";



GRANT ALL ON TABLE "public"."employee_weekly_schedules" TO "anon";
GRANT ALL ON TABLE "public"."employee_weekly_schedules" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_weekly_schedules" TO "service_role";



GRANT ALL ON TABLE "public"."employees" TO "anon";
GRANT ALL ON TABLE "public"."employees" TO "authenticated";
GRANT ALL ON TABLE "public"."employees" TO "service_role";



GRANT ALL ON TABLE "public"."exchange_rates" TO "anon";
GRANT ALL ON TABLE "public"."exchange_rates" TO "authenticated";
GRANT ALL ON TABLE "public"."exchange_rates" TO "service_role";



GRANT ALL ON TABLE "public"."expenses" TO "anon";
GRANT ALL ON TABLE "public"."expenses" TO "authenticated";
GRANT ALL ON TABLE "public"."expenses" TO "service_role";



GRANT ALL ON TABLE "public"."incomes" TO "anon";
GRANT ALL ON TABLE "public"."incomes" TO "authenticated";
GRANT ALL ON TABLE "public"."incomes" TO "service_role";



GRANT ALL ON TABLE "public"."incoming_einvoice_documents" TO "service_role";
GRANT SELECT ON TABLE "public"."incoming_einvoice_documents" TO "authenticated";



GRANT ALL ON TABLE "public"."incoming_order_alert_events" TO "service_role";



GRANT ALL ON TABLE "public"."invoice_items" TO "anon";
GRANT ALL ON TABLE "public"."invoice_items" TO "authenticated";
GRANT ALL ON TABLE "public"."invoice_items" TO "service_role";



GRANT ALL ON TABLE "public"."invoice_number_settings" TO "anon";
GRANT ALL ON TABLE "public"."invoice_number_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."invoice_number_settings" TO "service_role";



GRANT ALL ON TABLE "public"."invoice_payments" TO "anon";
GRANT ALL ON TABLE "public"."invoice_payments" TO "authenticated";
GRANT ALL ON TABLE "public"."invoice_payments" TO "service_role";



GRANT ALL ON TABLE "public"."invoices" TO "anon";
GRANT ALL ON TABLE "public"."invoices" TO "authenticated";
GRANT ALL ON TABLE "public"."invoices" TO "service_role";



GRANT ALL ON TABLE "public"."issued_invoice_artifacts" TO "service_role";
GRANT SELECT ON TABLE "public"."issued_invoice_artifacts" TO "authenticated";



GRANT ALL ON TABLE "public"."location_operating_hours" TO "anon";
GRANT ALL ON TABLE "public"."location_operating_hours" TO "authenticated";
GRANT ALL ON TABLE "public"."location_operating_hours" TO "service_role";



GRANT ALL ON TABLE "public"."locations" TO "anon";
GRANT ALL ON TABLE "public"."locations" TO "authenticated";
GRANT ALL ON TABLE "public"."locations" TO "service_role";



GRANT ALL ON TABLE "public"."mailbox_connections" TO "service_role";



GRANT ALL ON TABLE "public"."notification_read_states" TO "service_role";



GRANT ALL ON TABLE "public"."order_notification_devices" TO "service_role";



GRANT ALL ON TABLE "public"."order_notification_settings" TO "service_role";



GRANT ALL ON TABLE "public"."product_categories" TO "anon";
GRANT ALL ON TABLE "public"."product_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."product_categories" TO "service_role";



GRANT ALL ON TABLE "public"."product_channel_preferences" TO "anon";
GRANT ALL ON TABLE "public"."product_channel_preferences" TO "authenticated";
GRANT ALL ON TABLE "public"."product_channel_preferences" TO "service_role";



GRANT ALL ON TABLE "public"."product_syncs" TO "anon";
GRANT ALL ON TABLE "public"."product_syncs" TO "authenticated";
GRANT ALL ON TABLE "public"."product_syncs" TO "service_role";



GRANT ALL ON TABLE "public"."products" TO "anon";
GRANT ALL ON TABLE "public"."products" TO "authenticated";
GRANT ALL ON TABLE "public"."products" TO "service_role";



GRANT ALL ON SEQUENCE "public"."profile_number_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."profile_number_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."profile_number_seq" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."shifts" TO "anon";
GRANT ALL ON TABLE "public"."shifts" TO "authenticated";
GRANT ALL ON TABLE "public"."shifts" TO "service_role";



GRANT ALL ON TABLE "public"."store_integrations" TO "anon";
GRANT ALL ON TABLE "public"."store_integrations" TO "authenticated";
GRANT ALL ON TABLE "public"."store_integrations" TO "service_role";



GRANT ALL ON TABLE "public"."upgrade_requests" TO "anon";
GRANT ALL ON TABLE "public"."upgrade_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."upgrade_requests" TO "service_role";



GRANT ALL ON TABLE "public"."user_activity" TO "service_role";



GRANT ALL ON TABLE "public"."user_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."user_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."user_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."whatsapp_business_numbers" TO "anon";
GRANT ALL ON TABLE "public"."whatsapp_business_numbers" TO "authenticated";
GRANT ALL ON TABLE "public"."whatsapp_business_numbers" TO "service_role";



GRANT ALL ON TABLE "public"."whatsapp_connections" TO "anon";
GRANT ALL ON TABLE "public"."whatsapp_connections" TO "authenticated";
GRANT ALL ON TABLE "public"."whatsapp_connections" TO "service_role";



GRANT ALL ON TABLE "public"."whatsapp_webhook_events" TO "anon";
GRANT ALL ON TABLE "public"."whatsapp_webhook_events" TO "authenticated";
GRANT ALL ON TABLE "public"."whatsapp_webhook_events" TO "service_role";



GRANT ALL ON TABLE "public"."woocommerce_connections" TO "anon";
GRANT ALL ON TABLE "public"."woocommerce_connections" TO "authenticated";
GRANT ALL ON TABLE "public"."woocommerce_connections" TO "service_role";



GRANT SELECT ON TABLE "public"."workspace_addon_activations" TO "authenticated";



GRANT ALL ON TABLE "public"."workspace_addon_entitlement_selection_state" TO "service_role";
GRANT SELECT ON TABLE "public"."workspace_addon_entitlement_selection_state" TO "authenticated";



GRANT ALL ON TABLE "public"."workspace_addon_entitlement_selections" TO "service_role";
GRANT SELECT ON TABLE "public"."workspace_addon_entitlement_selections" TO "authenticated";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







