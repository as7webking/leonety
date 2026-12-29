begin;

-- A void has no replacement. Keep the existing two-entry correction RPC unchanged.
create function public.cash_book_reverse_entry_v1(
  p_company_id uuid, p_register_id uuid, p_original_entry_id uuid,
  p_correction_date date, p_correction_reason text, p_idempotency_key text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  reg public.cash_book_registers%rowtype;
  original public.cash_book_entries%rowtype;
  prior public.cash_book_entries%rowtype;
  result uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if p_correction_date is null or length(btrim(coalesce(p_correction_reason,''))) not between 1 and 2000
    or length(btrim(coalesce(p_idempotency_key,''))) not between 1 and 180 then
    raise exception 'Invalid reversal' using errcode='22023';
  end if;
  select * into reg from public.cash_book_registers
    where company_id=p_company_id and id=p_register_id for update;
  if not found then raise exception 'Unknown register' using errcode='P0002'; end if;

  select * into prior from public.cash_book_entries where company_id=p_company_id
    and register_id=p_register_id and idempotency_key='void:' || btrim(p_idempotency_key);
  if found then
    if prior.entry_kind='reversal' and prior.reverses_entry_id=p_original_entry_id
      and prior.created_by=auth.uid() and prior.entry_date=p_correction_date
      and prior.correction_reason=btrim(p_correction_reason) then return prior.id; end if;
    raise exception 'Conflicting reversal' using errcode='23505';
  end if;
  if not reg.active or p_correction_date <= reg.closed_through_date then
    raise exception 'Inactive register or closed period' using errcode='55000';
  end if;
  select * into original from public.cash_book_entries where company_id=p_company_id
    and register_id=p_register_id and id=p_original_entry_id for update;
  if not found then raise exception 'Unknown entry' using errcode='P0002'; end if;
  if original.entry_kind not in ('income','expense') or original.transfer_id is not null
    or p_correction_date < original.entry_date
    or exists(select from public.cash_book_invoice_payments where entry_id=original.id) then
    raise exception 'Invalid reversal target or date' using errcode='22023';
  end if;
  if exists(select from public.cash_book_entries where reverses_entry_id=original.id) then
    raise exception 'Already reversed' using errcode='23505';
  end if;
  insert into public.cash_book_entries(company_id,register_id,entry_kind,entry_date,amount_minor,
    description,created_by,idempotency_key,opening_confirmed,reverses_entry_id,correction_reason)
  values(p_company_id,p_register_id,'reversal',p_correction_date,original.amount_minor,
    left('Reversal: ' || original.description,2000),auth.uid(),'void:' || btrim(p_idempotency_key),
    false,original.id,btrim(p_correction_reason)) returning id into result;
  perform public.cash_book_assert_nonnegative(p_company_id,p_register_id);
  return result;
end;
$$;
revoke all on function public.cash_book_reverse_entry_v1(uuid,uuid,uuid,date,text,text) from public, anon, authenticated;
grant execute on function public.cash_book_reverse_entry_v1(uuid,uuid,uuid,date,text,text) to authenticated;
commit;
