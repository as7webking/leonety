-- Dedicated local synthetic fixtures only. Leave both addon state and records unchanged.
begin;
do $$
declare
  w uuid; actor uuid; inv uuid; payment uuid; source_id uuid; manual_id uuid;
begin
  select c.id,c.owner_id,p.invoice_id,p.payment_id into strict w,actor,inv,payment
  from public.companies c join auth.users u on u.id=c.owner_id
  join public.cash_book_invoice_payments p on p.company_id=c.id
  where c.name='E2E Synthetic Workspace A' and u.email='synthetic-e2e@example.invalid'
  limit 1;
  update public.workspace_addon_activations set enabled=false where company_id=w;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  source_id := public.record_paid_invoice_income(inv,'Synthetic payment');
  if public.record_paid_invoice_income(inv,'Retry') is distinct from source_id then
    raise exception 'Payment retry created another income';
  end if;
  update public.incomes set workspace_amount=amount, workspace_currency='EUR', exchange_rate=1,
    exchange_rate_at=now(),exchange_rate_date=current_date,exchange_rate_source='identity'
    where id=source_id and workspace_amount is null;
  if not exists(select from public.incomes where id=source_id and workspace_amount is not null)
    then raise exception 'Missing FX snapshot'; end if;
  begin
    update public.incomes set invoice_id=null, amount=1 where id=source_id;
    raise exception 'Linked income edited';
  exception when foreign_key_violation then null; end;
  begin
    delete from public.incomes where id=source_id;
    raise exception 'Linked income deleted';
  exception when foreign_key_violation then null; end;
  begin
    delete from public.invoice_payments where id=payment;
    if found then raise exception 'Posted payment deleted'; end if;
  exception when foreign_key_violation or insufficient_privilege then null; end;
  insert into public.expenses(company_id,amount,currency,date,description,category)
    values(w,10,'EUR',current_date,'Synthetic manual','Other') returning id into manual_id;
  update public.expenses set amount=11 where id=manual_id;
  delete from public.expenses where id=manual_id and amount=11;
  if not found then raise exception 'Manual expense blocked'; end if;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  if exists(select from public.incomes where id=source_id)
    then raise exception 'Cross-account read'; end if;
  update public.incomes set title='Unauthorized' where id=source_id;
  if found then raise exception 'Cross-account write'; end if;
end;
$$;
rollback;
