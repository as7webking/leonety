begin;
-- Unknown historical origin stays NULL. This marker is not an authorization grant.
alter table public.incomes add column imported_from_csv boolean;
alter table public.expenses add column imported_from_csv boolean;
create function public.keep_finance_import_origin() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.imported_from_csv is distinct from old.imported_from_csv then
    raise exception 'Immutable import origin' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.keep_finance_import_origin() from public, anon, authenticated;
create trigger keep_income_import_origin before update of imported_from_csv on public.incomes
  for each row execute function public.keep_finance_import_origin();
create trigger keep_expense_import_origin before update of imported_from_csv on public.expenses
  for each row execute function public.keep_finance_import_origin();
commit;
