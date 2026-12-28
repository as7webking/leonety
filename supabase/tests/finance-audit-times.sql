-- Dedicated local synthetic owner only. No persisted fixtures.
begin;
set local time zone 'Europe/Berlin';
do $$
declare
  w uuid; actor uuid; row_id uuid; created timestamptz; modified timestamptz;
  started timestamptz := clock_timestamp();
  reg uuid; entry uuid;
begin
  select c.id,c.owner_id into strict w,actor from public.companies c
    join auth.users u on u.id=c.owner_id
    where c.name='E2E Synthetic Workspace A' and u.email='synthetic-e2e@example.invalid';
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  insert into public.incomes(company_id,date,description,amount,category,currency,created_at,updated_at)
    values(w,current_date,'Same day',2,'Other','EUR','2000-01-01','2099-01-01')
    returning id,created_at,updated_at into row_id,created,modified;
  assert created between started and clock_timestamp() and modified is null;
  assert exists(select from public.incomes where id=row_id and transaction_time is null);
  update public.incomes set date=current_date-3 where id=row_id returning updated_at into modified;
  assert modified between created and clock_timestamp();
  update public.incomes set date=date where id=row_id;
  assert exists(select from public.incomes where id=row_id and date=current_date-3
    and created_at=created and updated_at=modified);
  begin
    update public.incomes set created_at='1999-01-01' where id=row_id;
    raise exception 'Creation time was editable';
  exception when insufficient_privilege then null; end;
  insert into public.expenses(company_id,date,description,amount,category,currency)
    values(w,current_date-4,'Late entry',1,'Other','EUR') returning id into row_id;
  assert exists(select from public.expenses where id=row_id and date=current_date-4
    and created_at between started and clock_timestamp() and updated_at is null);
  begin
    update public.expenses set updated_at='1999-01-01' where id=row_id;
    raise exception 'Modification time was editable';
  exception when insufficient_privilege then null; end;
  update public.expenses set date='2026-10-25', transaction_time='02:15:39' where id=row_id;
  set local time zone 'America/Los_Angeles';
  assert exists(select from public.expenses where id=row_id and date='2026-10-25'
    and transaction_time=time '02:15:39' and updated_at is not null);
  update public.expenses set transaction_time='00:00:00' where id=row_id;
  assert exists(select from public.expenses where id=row_id and transaction_time=time '00:00:00');
  update public.expenses set transaction_time=null where id=row_id;
  assert exists(select from public.expenses where id=row_id and transaction_time is null);
  set local time zone 'Europe/Berlin';
  reg := public.cash_book_create_register_v1(w,'E2E audit rollback','EUR');
  perform public.cash_book_post_entry_v2(w,reg,'opening',current_date-3,500,'Opening',null,null,'open',true);
  entry := public.cash_book_post_entry_v2(w,reg,'expense',current_date-2,100,'Late',null,null,'late',false);
  perform public.cash_book_correct_entry_v2(w,reg,entry,current_date,'expense',100,'Corrected',null,null,'Correction','reverse');
  assert exists(select from public.cash_book_entries where id=entry and entry_date=current_date-2
    and created_at between started and clock_timestamp());
  assert exists(select from public.cash_book_entries where reverses_entry_id=entry and entry_date=current_date
    and created_at between started and clock_timestamp());
  begin
    update public.cash_book_entries set created_at='1999-01-01' where id=entry;
    if found then raise exception 'Posting time was editable'; end if;
  exception when insufficient_privilege then null; end;
end;
$$;
rollback;
