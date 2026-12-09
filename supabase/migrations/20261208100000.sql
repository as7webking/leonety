-- Kassenbuch DE workspace-specific preferences; no ledger or activation data is changed.
begin;

do $preflight$
begin
  if to_regclass('public.companies') is null
    or to_regclass('public.cash_book_registers') is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null then
    raise exception 'Kassenbuch settings prerequisites are missing; inspect the workspace and cash-book schema';
  end if;
  if to_regclass('public.cash_book_settings') is not null
    or to_regprocedure('public.cash_book_settings_access_v1(uuid,boolean)') is not null
    or to_regprocedure('public.cash_book_save_settings_v1(uuid,uuid,text,text,smallint,text,text,text,smallint)') is not null then
    raise exception 'Kassenbuch settings objects already exist; inspect schema drift before applying';
  end if;
end;
$preflight$;

create table public.cash_book_settings (
  company_id uuid primary key references public.companies(id) on delete restrict,
  default_register_id uuid,
  default_reporting_period text not null default 'current_month'
    check (default_reporting_period in ('current_month', 'previous_month', 'current_year', 'all_dates')),
  receipt_number_prefix text not null default 'KB'
    check (receipt_number_prefix ~ '^[A-Za-z0-9._-]{1,24}$'),
  receipt_number_width smallint not null default 6 check (receipt_number_width between 1 and 12),
  print_density text not null default 'standard' check (print_density in ('standard', 'compact')),
  csv_format text not null default 'standard' check (csv_format in ('standard', 'german')),
  reconciliation_input text not null default 'manual' check (reconciliation_input in ('manual', 'denominations')),
  fiscal_year_start_month smallint not null default 1 check (fiscal_year_start_month between 1 and 12),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  constraint cash_book_settings_default_register_fkey
    foreign key (company_id, default_register_id)
    references public.cash_book_registers(company_id, id) on delete restrict
);

create function public.cash_book_settings_access_v1(p_company_id uuid, p_require_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.cash_book_assert_access(p_company_id, p_require_enabled);
  return true;
exception
  when insufficient_privilege then return false;
end;
$function$;

create function public.cash_book_settings_audit_v1()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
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
$function$;

create trigger cash_book_settings_set_audit
before insert or update on public.cash_book_settings
for each row execute function public.cash_book_settings_audit_v1();

create function public.cash_book_save_settings_v1(
  p_company_id uuid,
  p_default_register_id uuid,
  p_default_reporting_period text,
  p_receipt_number_prefix text,
  p_receipt_number_width smallint,
  p_print_density text,
  p_csv_format text,
  p_reconciliation_input text,
  p_fiscal_year_start_month smallint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
$function$;

alter table public.cash_book_settings enable row level security;
create policy cash_book_settings_owner_read
  on public.cash_book_settings for select to authenticated
  using (public.cash_book_settings_access_v1(company_id, false));

revoke all on table public.cash_book_settings from public, anon, authenticated, service_role;
grant select on table public.cash_book_settings to authenticated;
revoke all on function public.cash_book_settings_access_v1(uuid, boolean) from public, anon;
grant execute on function public.cash_book_settings_access_v1(uuid, boolean) to authenticated;
revoke all on function public.cash_book_settings_audit_v1() from public, anon, authenticated;
revoke all on function public.cash_book_save_settings_v1(uuid, uuid, text, text, smallint, text, text, text, smallint) from public, anon;
grant execute on function public.cash_book_save_settings_v1(uuid, uuid, text, text, smallint, text, text, text, smallint) to authenticated;

comment on table public.cash_book_settings is
  'Kassenbuch DE preferences scoped to one workspace; settings cannot alter cash-ledger integrity rules.';
comment on column public.cash_book_settings.receipt_number_prefix is
  'Formatting hint for manually assigned future receipt numbers; this setting does not allocate or renumber receipts.';

commit;
