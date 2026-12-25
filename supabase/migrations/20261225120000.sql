begin;

-- Protect source records regardless of the current addon state. A cash-book
-- closure is register-specific, not a freeze on unrelated manual transactions.
create function public.guard_finance_source_record() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  linked boolean;
begin
  if tg_op = 'UPDATE' and new is not distinct from old then return new; end if;

  if tg_table_name = 'expenses' and exists (
    select from public.stock_movements m
    where m.company_id = old.company_id and m.linked_expense_id::text = old.id::text
  ) then
    raise exception 'Linked stock expense' using errcode = '23503';
  end if;

  select exists (
    select from public.invoices i
    where i.company_id = old.company_id and (i.status <> 'draft' or i.issued_at is not null)
      and (i.id = old.invoice_id or (
        tg_table_name = 'incomes' and old.invoice_id is null and i.status = 'paid'
        and old.category = 'Invoice Payment'
        and old.description = 'Invoice ' || i.invoice_number || ' paid'
        and old.currency = i.currency and round(old.amount::numeric, 2) = round(i.total::numeric, 2)
      ))
  ) into linked;

  if linked then
    if tg_op = 'UPDATE' and tg_table_name = 'incomes' then
      -- record_paid_invoice_income can attach a matching legacy payment.
      if old.invoice_id is null and exists (
        select from public.invoices i where i.id = new.invoice_id and i.company_id = old.company_id
          and i.status = 'paid' and old.description = 'Invoice ' || i.invoice_number || ' paid'
          and i.currency = old.currency and round(i.total::numeric, 2) = round(old.amount::numeric, 2)
          and i.client_id is not distinct from new.client_id and i.invoice_number = new.reference
      ) and (to_jsonb(new) - array['invoice_id','client_id','reference','payment_method'])
          = (to_jsonb(old) - array['invoice_id','client_id','reference','payment_method'])
      then return new; end if;

      -- The invoice workflow fills its FX snapshot immediately after the RPC.
      if old.invoice_id is not null and old.workspace_amount is null and old.exchange_rate_at is null
        and new.workspace_amount is not null and new.exchange_rate_at is not null
        and new.exchange_rate > 0 and new.exchange_rate_source is not null
        and (to_jsonb(new) - array['workspace_amount','workspace_currency','exchange_rate',
          'exchange_rate_source','exchange_rate_at','exchange_rate_date'])
          = (to_jsonb(old) - array['workspace_amount','workspace_currency','exchange_rate',
          'exchange_rate_source','exchange_rate_at','exchange_rate_date'])
      then return new; end if;
    end if;
    raise exception 'Linked invoice record' using errcode = '23503';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_finance_source_record() from public, anon, authenticated;
create trigger protect_income_source before update or delete on public.incomes
  for each row execute function public.guard_finance_source_record();
create trigger protect_expense_source before update or delete on public.expenses
  for each row execute function public.guard_finance_source_record();

commit;
