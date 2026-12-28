-- Run on the dedicated local stack after the synthetic invoice workflow.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  actor uuid; workspace uuid; customer uuid; issued uuid; draft uuid;
  original jsonb; number_used text; enabled_mode boolean;
begin
  select c.owner_id,c.id,i.client_id,i.id,i.document_snapshot,i.invoice_number
    into strict actor,workspace,customer,issued,original,number_used
  from public.companies c join auth.users u on u.id=c.owner_id
  join public.invoices i on i.company_id=c.id
  join public.clients b on b.id=i.client_id and b.company_id=c.id
  where c.name='E2E Synthetic Workspace A' and u.email='synthetic-e2e@example.invalid'
    and b.name like 'e2e-%' and i.status='sent' and i.document_snapshot is not null
  order by i.created_at desc limit 1;

  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  update public.companies set name='Synthetic renamed workspace' where id=workspace;
  assert found;
  update public.clients set name='Synthetic renamed customer' where id=customer;
  assert found;

  foreach enabled_mode in array array[true,false] loop
    reset role;
    update public.workspace_addon_activations set enabled=enabled_mode
      where company_id=workspace and addon_id='kassenbuch-de';
    assert found;
    set local role authenticated;
    insert into public.invoices(company_id,invoice_number,currency,status,client_id)
      values(workspace,'draft-'||gen_random_uuid(),'EUR','draft',customer) returning id into draft;
    delete from public.invoices where id=draft;
    assert found;
    begin
      insert into public.invoices(company_id,invoice_number,currency,status)
        values(workspace,number_used,'EUR','draft');
      raise exception 'Duplicate invoice number accepted';
    exception when unique_violation then null; end;
    begin
      update public.invoices set total=total+1 where id=issued;
      assert not found;
    exception when sqlstate '55000' or insufficient_privilege then null; end;
    begin
      delete from public.invoices where id=issued;
      assert not found;
    exception when sqlstate '55000' or insufficient_privilege then null; end;
    assert exists(select from public.invoices where id=issued and document_snapshot=original);
    assert not has_table_privilege('authenticated','public.issued_invoice_artifacts','UPDATE,DELETE,INSERT');
  end loop;
end;
$$;
rollback;
