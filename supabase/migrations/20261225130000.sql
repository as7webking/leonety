begin;

-- No backfill: null means no recorded modification, not a known historical time.
alter table public.incomes add column updated_at timestamptz;
alter table public.expenses add column updated_at timestamptz;
alter table public.invoice_payments add column updated_at timestamptz;

create function public.stamp_finance_record() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := clock_timestamp();
    if tg_table_name <> 'cash_book_entries' then
      new.updated_at := null;
    end if;
  else
    if new.created_at is distinct from old.created_at or new.updated_at is distinct from old.updated_at then
      raise exception 'Server-managed financial timestamps' using errcode = '42501';
    end if;
    if new is distinct from old then
      new.updated_at := clock_timestamp();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_finance_record() from public, anon, authenticated;

-- Stamp after source guards so a legitimate first FX snapshot is still recognized.
create trigger zz_stamp_income before insert or update on public.incomes
  for each row execute function public.stamp_finance_record();
create trigger zz_stamp_expense before insert or update on public.expenses
  for each row execute function public.stamp_finance_record();
create trigger zz_stamp_invoice_payment before insert or update on public.invoice_payments
  for each row execute function public.stamp_finance_record();
-- Cash entries are append-only. Never add a modification path.
create trigger zz_stamp_cash_posting before insert on public.cash_book_entries
  for each row execute function public.stamp_finance_record();

commit;
