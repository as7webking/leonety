begin;

-- NULL means unknown provenance. Never infer inactivity from today's switch alone.
alter table public.invoices add column saved_without_cash_book boolean;

create function public.capture_invoice_cash_mode() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' or (old.status='draft' and new.status<>'draft') then
    perform 1 from public.companies where id=new.company_id for update;
    new.saved_without_cash_book := not exists (
      select from public.workspace_addon_activations where company_id=new.company_id
        and addon_id='kassenbuch-de' and enabled for share
    );
  else
    new.saved_without_cash_book := old.saved_without_cash_book;
  end if;
  if new.status='paid' then new.saved_without_cash_book := false; end if;
  return new;
end;
$$;
revoke all on function public.capture_invoice_cash_mode() from public, anon, authenticated;
-- Run after the existing content guard: only this trigger can set the marker.
create trigger zz_capture_invoice_cash_mode before insert or update on public.invoices
  for each row execute function public.capture_invoice_cash_mode();

-- Only the owner may operate on ordinary, unencumbered invoices.
create function public.manageable_invoice_ids(p_company uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select i.id from public.invoices i join public.companies c on c.id=i.company_id
  left join public.workspace_addon_activations a on a.company_id=c.id and a.addon_id='kassenbuch-de'
  where c.id=p_company and c.owner_id=auth.uid() and not coalesce(a.enabled,false)
    and (i.saved_without_cash_book or (i.saved_without_cash_book is null and
      (a.company_id is null or (i.created_at<a.created_at and i.issued_at<a.created_at))))
    and i.status in ('sent','overdue','cancelled')
    and i.document_snapshot->>'schemaVersion' in ('2','3','4')
    and i.preceding_invoice_id is null
    and not exists(select from public.invoices r where r.preceding_invoice_id=i.id)
    and not exists(select from public.invoice_payments p where p.invoice_id=i.id)
    and not exists(select from public.issued_invoice_artifacts f where f.invoice_id=i.id)
    and not exists(select from public.expenses e where e.invoice_id=i.id)
    and not exists(select from public.incomes n where n.company_id=c.id and
      (n.invoice_id=i.id or n.description='Invoice ' || i.invoice_number || ' paid'))
$$;

-- An invoker cannot grant themselves an exception with set_config: both the
-- effective role of the definer and the transaction-local row ID must match.
create function public.invoice_revision_scope(p_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select current_user = pg_get_userbyid((select proowner from pg_proc
    where oid='public.invoice_revision_scope(uuid)'::regprocedure))
    and coalesce(current_setting('leonety.revising_invoice',true)=p_id::text,false)
$$;
drop trigger trg_prevent_finalized_invoice_content_change on public.invoices;
create trigger trg_prevent_finalized_invoice_content_change before update on public.invoices
  for each row when (not public.invoice_revision_scope(old.id))
  execute function public.prevent_finalized_invoice_content_change();
drop trigger trg_prevent_finalized_invoice_delete on public.invoices;
create trigger trg_prevent_finalized_invoice_delete before delete on public.invoices
  for each row when (not public.invoice_revision_scope(old.id))
  execute function public.prevent_finalized_invoice_delete();
drop trigger trg_prevent_invoice_document_snapshot_change on public.invoices;
create trigger trg_prevent_invoice_document_snapshot_change before update of document_snapshot,status on public.invoices
  for each row when (not public.invoice_revision_scope(old.id))
  execute function public.prevent_invoice_document_snapshot_change();

create function public.manage_saved_invoice(p_company uuid,p_id uuid,p_updated timestamptz,
  p_action text,p_invoice jsonb default null,p_items jsonb default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  original public.invoices%rowtype;
  revised public.invoices%rowtype;
begin
  perform 1 from public.companies where id=p_company and owner_id=auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  perform 1 from public.workspace_addon_activations where company_id=p_company and addon_id='kassenbuch-de' for share;
  select * into strict original from public.invoices where company_id=p_company and id=p_id
    and updated_at=p_updated for update;
  if not exists(select from public.manageable_invoice_ids(p_company) as allowed(id) where allowed.id=p_id) then
    raise insufficient_privilege;
  end if;
  perform set_config('leonety.revising_invoice',p_id::text,true);
  if p_action='delete' then
    delete from public.invoices where id=p_id;
  elsif p_action='update' then
    revised := jsonb_populate_record(original,p_invoice);
    if revised.status not in ('sent','overdue','cancelled','paid')
      or (p_invoice->'document_snapshot'->>'schemaVersion') is distinct from '4'
      or coalesce(jsonb_array_length(p_items),0)=0
      or (revised.client_id is not null and not exists(select from public.clients where id=revised.client_id and company_id=p_company))
      or (original.contract_id is not null and revised.client_id is distinct from original.client_id)
      then raise invalid_parameter_value; end if;
    -- Transition inside this transaction only, keeping line-item guards in force.
    update public.invoices set status='draft',document_snapshot=null,issued_at=null where id=p_id;
    delete from public.invoice_items where invoice_id=p_id;
    insert into public.invoice_items(invoice_id,description,quantity,unit_price,tax_rate,line_total,unit)
      select p_id,description,quantity,unit_price,tax_rate,line_total,unit
      from jsonb_to_recordset(p_items) as x(description text,quantity numeric,unit_price numeric,
        tax_rate numeric,line_total numeric,unit text);
    update public.invoices set client_id=revised.client_id,invoice_number=revised.invoice_number,
      issue_date=revised.issue_date,due_date=revised.due_date,currency=revised.currency,
      subtotal=revised.subtotal,tax_amount=revised.tax_amount,total=revised.total,
      status=revised.status,notes=revised.notes,payment_terms=revised.payment_terms,
      seller_snapshot=revised.seller_snapshot,buyer_snapshot=revised.buyer_snapshot,
      document_snapshot=revised.document_snapshot,issued_at=original.issued_at,updated_at=clock_timestamp()
      where id=p_id;
  else raise invalid_parameter_value;
  end if;
  perform set_config('leonety.revising_invoice','',true);
  return p_id;
end;
$$;
revoke all on function public.manageable_invoice_ids(uuid),public.manage_saved_invoice(uuid,uuid,timestamptz,text,jsonb,jsonb) from public,anon;
grant execute on function public.manageable_invoice_ids(uuid),public.manage_saved_invoice(uuid,uuid,timestamptz,text,jsonb,jsonb) to authenticated;
commit;
