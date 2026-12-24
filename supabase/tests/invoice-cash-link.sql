-- Run only against the dedicated local Supabase with synthetic invoice fixtures.
begin;
-- Force a failure after the ledger insert to verify both writes roll back.
create function pg_temp.reject_test_link() returns trigger language plpgsql as $$
begin
  if current_setting('test.reject_link', true) = 'yes' then
    raise exception 'test rejection' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger reject_test_link before insert on public.cash_book_invoice_payments
  for each row execute function pg_temp.reject_test_link();
do $$
declare
  w uuid; actor uuid; inv uuid; reg uuid; pay uuid; other uuid; channel text; entry uuid;
begin
  select c.id,c.owner_id,i.id into strict w,actor,inv from public.companies c
    join public.invoices i on i.company_id=c.id
    where c.name='E2E Synthetic Workspace A' and i.status='sent'
      and i.seller_snapshot->'draftSender'->>'legal_name' like 'e2e-%' limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  update public.invoices set status='paid' where id=inv;
  insert into public.invoice_payments(company_id,invoice_id,amount,currency,paid_at,method)
    values(w,inv,12.34,'EUR',current_date,'cash') returning id into pay;
  insert into public.workspace_addon_activations(company_id,addon_id,enabled,updated_by)
    values(w,'kassenbuch-de',false,actor)
    on conflict (company_id,addon_id) do update set enabled=false;
  set local role authenticated;
  begin
    perform public.cash_book_link_payment_v1(w,inv,pay,gen_random_uuid(),12.34,'EUR',current_date,true);
    raise exception 'inactive accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  update public.workspace_addon_activations set enabled=true where company_id=w and addon_id='kassenbuch-de';
  set local role authenticated;
  reg := public.cash_book_create_register_v1(w,'E2E Cash rollback','EUR');
  perform public.cash_book_post_entry_v2(w,reg,'opening',current_date,0,'Opening',null,null,'open',true);
  foreach channel in array array['bank_transfer','card'] loop
    other := gen_random_uuid();
    insert into public.invoice_payments(id,company_id,invoice_id,amount,currency,paid_at,method)
      values(other,w,inv,12.34,'EUR',current_date,channel);
    begin
      perform public.cash_book_link_payment_v1(w,inv,other,reg,12.34,'EUR',current_date,true);
      raise exception 'noncash accepted';
    exception when no_data_found then null; end;
  end loop;
  begin
    perform public.cash_book_link_payment_v1(w,inv,pay,reg,12.34,'EUR',current_date,false);
    raise exception 'missing confirmation accepted';
  exception when invalid_parameter_value then null; end;
  perform set_config('test.reject_link','yes',true);
  begin
    perform public.cash_book_link_payment_v1(w,inv,pay,reg,12.34,'EUR',current_date,true);
    raise exception 'unexpected insert';
  exception when check_violation then null; end;
  assert not exists(select from public.cash_book_entries where register_id=reg and entry_kind='income');
  perform set_config('test.reject_link','no',true);
  entry := public.cash_book_link_payment_v1(w,inv,pay,reg,12.34,'EUR',current_date,true);
  assert public.cash_book_link_payment_v1(w,inv,pay,reg,12.34,'EUR',current_date,true)=entry;
  assert (select count(*)=1 and sum(amount_minor)=1234 from public.cash_book_entries where register_id=reg and entry_kind='income');
  begin
    delete from public.cash_book_invoice_payments where payment_id=pay;
    raise exception 'link deleted';
  exception when insufficient_privilege then null; end;
  perform public.cash_book_correct_entry_v2(w,reg,entry,current_date,'income',1234,'Corrected description',null,null,'Description correction','reverse');
  assert exists(select from public.cash_book_entries where reverses_entry_id=entry);
  reset role;
  update public.workspace_addon_activations set enabled=false where company_id=w and addon_id='kassenbuch-de';
  set local role authenticated;
  assert exists(select from public.cash_book_invoice_payments where payment_id=pay);
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  assert not exists(select from public.cash_book_invoice_payments where payment_id=pay);
  begin
    perform public.cash_book_link_payment_v1(w,inv,pay,reg,12.34,'EUR',current_date,true);
    raise exception 'foreign user accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  update public.workspace_addon_activations set enabled=true where company_id=w and addon_id='kassenbuch-de';
  set local role authenticated;
  assert public.cash_book_link_payment_v1(w,inv,pay,reg,12.34,'EUR',current_date,true)=entry;
end;
$$;
rollback;
