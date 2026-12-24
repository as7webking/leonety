begin;

-- A linked allocation cannot be moved, reclassified, deleted or repriced.
create unique index invoice_payments_cash_identity on public.invoice_payments
  (id, company_id, invoice_id, method, amount, currency, paid_at);
create table public.cash_book_invoice_payments (
  payment_id uuid primary key,
  company_id uuid not null,
  invoice_id uuid not null,
  method text not null default 'cash' check (method = 'cash'),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null,
  paid_at date not null,
  register_id uuid not null,
  entry_id uuid not null unique,
  foreign key (payment_id, company_id, invoice_id, method, amount, currency, paid_at)
    references public.invoice_payments(id, company_id, invoice_id, method, amount, currency, paid_at),
  foreign key (company_id, register_id, entry_id)
    references public.cash_book_entries(company_id, register_id, id)
);
create index cash_book_invoice_register on public.cash_book_invoice_payments(company_id, register_id);
alter table public.cash_book_invoice_payments enable row level security;
revoke all on public.cash_book_invoice_payments from public, anon, authenticated, service_role;
grant select on public.cash_book_invoice_payments to authenticated;
create policy invoice_link_history on public.cash_book_invoice_payments
  for select to authenticated using (public.cash_book_can_read_v1(company_id));
create trigger invoice_link_immutable before update or delete on public.cash_book_invoice_payments
  for each row execute function public.cash_book_guard_entry_append_only();

create function public.cash_book_link_payment_v1(
  p_company_id uuid, p_invoice_id uuid, p_payment_id uuid, p_register_id uuid,
  p_amount numeric, p_currency text, p_date date, p_confirmed boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  payment public.invoice_payments%rowtype;
  prior public.cash_book_invoice_payments%rowtype;
  invoice_ref text;
  minor numeric;
  posted uuid;
begin
  if p_confirmed is not true then raise exception 'Confirmation required' using errcode='22023'; end if;
  perform public.cash_book_assert_access(p_company_id, true);
  select i.invoice_number into strict invoice_ref from public.invoices i
    where i.company_id=p_company_id and i.id=p_invoice_id and i.status='paid'
    for share;
  select p.* into strict payment from public.invoice_payments p
    where p.company_id=p_company_id and p.invoice_id=p_invoice_id and p.id=p_payment_id
      and p.method='cash' and p.amount=p_amount and p.amount>0
      and p.paid_at=p_date and p.currency=p_currency for update;
  select * into prior from public.cash_book_invoice_payments where payment_id=p_payment_id;
  if found then
    if prior.register_id=p_register_id then return prior.entry_id; end if;
    raise exception 'Already linked' using errcode='23505';
  end if;
  perform 1 from public.cash_book_registers r where r.company_id=p_company_id
    and r.id=p_register_id and r.currency=payment.currency and r.active for update;
  if not found then raise exception 'Invalid register' using errcode='22023'; end if;
  -- Only known invoice currencies; never guess a new currency's scale.
  minor := payment.amount * case
    when payment.currency='JPY' then 1
    when payment.currency in ('EUR','GBP','CHF','DKK','NOK','SEK','PLN','CZK','HUF','RON',
      'RUB','USD','CAD','AUD','TRY','AMD','GEL','AZN','UAH','KZT') then 100 end;
  if minor is null or minor<>trunc(minor) then raise exception 'Invalid precision' using errcode='22023'; end if;
  posted := public.cash_book_post_entry_v2(p_company_id,p_register_id,'income',payment.paid_at,
    minor::bigint,invoice_ref,null,invoice_ref,'invoice-payment:' || gen_random_uuid()::text,false);
  insert into public.cash_book_invoice_payments
    (payment_id,company_id,invoice_id,amount,currency,paid_at,register_id,entry_id)
    values(payment.id,p_company_id,p_invoice_id,payment.amount,payment.currency,payment.paid_at,p_register_id,posted);
  return posted;
end;
$$;
revoke all on function public.cash_book_link_payment_v1(uuid,uuid,uuid,uuid,numeric,text,date,boolean) from public, anon, authenticated;
grant execute on function public.cash_book_link_payment_v1(uuid,uuid,uuid,uuid,numeric,text,date,boolean) to authenticated;
commit;
