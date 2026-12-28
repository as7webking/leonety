-- Dedicated E2E stack: A previously activated, B never activated. No fixtures retained.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  a uuid; b uuid; actor uuid; draft uuid; reg uuid; entry uuid; item uuid;
  ids text[] := array['kassenbuch-de'];
  history jsonb; register_state jsonb; transition boolean; first_time timestamptz;
begin
  select c.id,c.owner_id into strict a,actor from public.companies c
    join auth.users u on u.id=c.owner_id
    where c.name='E2E Synthetic Workspace A' and u.email='synthetic-e2e@example.invalid';
  select id into strict b from public.companies where owner_id=actor and name='E2E Synthetic Workspace B';
  assert not exists(select from public.workspace_addon_activations where company_id=b);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claim.role','service_role',true);
  set local role service_role;
  perform public.set_workspace_addon_activation_with_limit_v1(actor,actor,a,ids[1],false,1,ids,ids);
  set local role authenticated;
  perform set_config('request.jwt.claim.role','authenticated',true);
  insert into public.invoices(company_id,invoice_number,currency,status)
    values(b,'TEST-'||gen_random_uuid(),'EUR','draft') returning id into draft;
  delete from public.invoices where id=draft;
  assert found;
  foreach transition in array array[true,false,true] loop
    insert into public.incomes(company_id,date,description,amount,category,currency)
      values(b,current_date,'Manual',10,'Other','EUR') returning id into item;
    update public.incomes set amount=11 where id=item;
    assert found;
    delete from public.incomes where id=item;
    assert found;

    set local role service_role;
    perform set_config('request.jwt.claim.role','service_role',true);
    assert public.set_workspace_addon_activation_with_limit_v1(actor,actor,b,ids[1],transition,1,ids,ids)->>'ok'='true';
    assert public.set_workspace_addon_activation_with_limit_v1(actor,actor,b,ids[1],transition,1,ids,ids)->>'unchanged'='true';
    set local role authenticated;
    perform set_config('request.jwt.claim.role','authenticated',true);
    if reg is null then
      select first_activated_at into strict first_time from public.workspace_addon_lifecycle where company_id=b;
      assert first_time is not null;
      reg := public.cash_book_create_register_v1(b,'Lifecycle','EUR');
      perform public.cash_book_post_entry_v2(b,reg,'opening',current_date-3,500,'Opening',null,null,'open',true);
      entry := public.cash_book_post_entry_v2(b,reg,'expense',current_date-2,100,'Late',null,null,'late',false);
      assert entry=public.cash_book_post_entry_v2(b,reg,'expense',current_date-2,100,'Late',null,null,'late',false);
      perform public.cash_book_correct_entry_v2(b,reg,entry,current_date,'expense',100,'Corrected',null,null,'Correction','reverse');
      select jsonb_agg(to_jsonb(e) order by id) into history from public.cash_book_entries e where register_id=reg;
      assert jsonb_array_length(history)=4;
      begin
        perform public.cash_book_reverse_entry_v1(b,reg,entry,current_date,'Duplicate','another-key');
        raise exception 'Second reversal succeeded';
      exception when unique_violation then null; end;
      select to_jsonb(r) into strict register_state from public.cash_book_registers r where id=reg;
    elsif not transition then
      begin
        perform public.cash_book_reverse_entry_v1(b,reg,entry,current_date,'Disabled','disabled');
        raise exception 'Disabled reversal succeeded';
      exception when insufficient_privilege then null; end;
      begin
        perform public.cash_book_post_entry_v2(b,reg,'income',current_date,1,'Disabled',null,null,'disabled',false);
        raise exception 'Disabled posting succeeded';
      exception when insufficient_privilege then null; end;
    end if;
    begin
      update public.cash_book_entries set created_at=now() where id=entry;
      assert not found;
    exception when insufficient_privilege then null; end;
    begin
      delete from public.cash_book_entries where id=entry;
      assert not found;
    exception when insufficient_privilege then null; end;
    assert history=(select jsonb_agg(to_jsonb(e) order by id) from public.cash_book_entries e where register_id=reg);
    assert register_state=(select to_jsonb(r) from public.cash_book_registers r where id=reg);
  end loop;
  assert (select count(*) from public.workspace_addon_events where company_id=b)=3;
  assert exists(select from public.workspace_addon_lifecycle where company_id=b and enabled
    and first_activated_at=first_time and last_deactivated_at between first_time and last_activated_at);
  assert not has_table_privilege('authenticated','public.workspace_addon_events','INSERT,UPDATE,DELETE');
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin
    perform public.cash_book_reverse_entry_v1(b,reg,entry,current_date,'Unauthorized','foreign');
    raise exception 'Unauthorized reversal succeeded';
  exception when insufficient_privilege then null; end;
  assert not exists(select from public.workspace_addon_events where company_id=b);
  assert not exists(select from public.cash_book_entries where register_id=reg);
end;
$$;
rollback;
