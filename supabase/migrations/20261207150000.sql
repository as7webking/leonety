-- PREPARED: extend private Kassenbuch receipts with immutable document metadata,
-- multiple attachments per posting and auditable superseding links.
-- Apply only after 20261201150000.sql in an isolated database. Do not apply to
-- production without separate approval and schema/storage verification.

begin;

do $preflight$
begin
  if to_regclass('public.cash_book_registers') is null
    or to_regclass('public.cash_book_entries') is null
    or to_regclass('public.cash_book_receipt_attachments') is null
    or to_regclass('storage.objects') is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regprocedure('public.cash_book_attach_receipt_v1(uuid,uuid,uuid,text,text,text,bigint,text)') is null
    or not exists (
      select 1 from storage.buckets where id = 'cash-book-receipts' and public = false
    ) then
    raise exception 'Private receipt prerequisites are incomplete; inspect storage and Kassenbuch schema before applying';
  end if;
  if to_regclass('public.cash_book_receipt_details') is not null
    or to_regprocedure('public.cash_book_attach_receipt_v2(uuid,uuid,uuid,text,text,text,bigint,date,text,text,uuid,text)') is not null
    or not exists (
      select 1 from pg_catalog.pg_constraint
      where conrelid = 'public.cash_book_receipt_attachments'::regclass
        and conname = 'cash_book_receipt_attachments_one_per_entry'
    )
    or exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'cash_book_receipt_attachments'
        and column_name in ('receipt_date', 'external_receipt_number', 'receipt_description')
    ) then
    raise exception 'Receipt extension objects already exist or the expected single-attachment schema differs; inspect drift';
  end if;
end;
$preflight$;

alter table public.cash_book_receipt_attachments
  drop constraint cash_book_receipt_attachments_one_per_entry;
alter table public.cash_book_receipt_attachments
  add constraint cash_book_receipt_attachments_entry_identity
    unique (company_id, register_id, entry_id, id);

create table public.cash_book_receipt_details (
  receipt_id uuid primary key,
  company_id uuid not null,
  register_id uuid not null,
  entry_id uuid not null,
  receipt_date date not null,
  external_receipt_number text,
  receipt_description text not null check (length(btrim(receipt_description)) between 1 and 1000),
  supersedes_receipt_id uuid,
  change_reason text,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  constraint cash_book_receipt_details_scope_fkey
    foreign key (company_id, register_id, receipt_id)
    references public.cash_book_receipt_attachments(company_id, register_id, id) on delete restrict,
  constraint cash_book_receipt_details_entry_fkey
    foreign key (company_id, register_id, entry_id)
    references public.cash_book_entries(company_id, register_id, id) on delete restrict,
  constraint cash_book_receipt_details_supersedes_fkey
    foreign key (company_id, register_id, entry_id, supersedes_receipt_id)
    references public.cash_book_receipt_attachments(company_id, register_id, entry_id, id) on delete restrict,
  constraint cash_book_receipt_details_supersedes_shape check (
    (supersedes_receipt_id is null and change_reason is null)
    or (supersedes_receipt_id is not null and length(btrim(coalesce(change_reason, ''))) between 1 and 1000)
  ),
  constraint cash_book_receipt_details_external_number_length check (
    external_receipt_number is null or length(btrim(external_receipt_number)) between 1 and 120
  )
);

create unique index cash_book_receipt_details_one_replacement
  on public.cash_book_receipt_details(company_id, register_id, supersedes_receipt_id)
  where supersedes_receipt_id is not null;
create index cash_book_receipt_details_entry_history
  on public.cash_book_receipt_details(company_id, register_id, entry_id, receipt_date, receipt_id);

alter table public.cash_book_receipt_details enable row level security;
create policy cash_book_receipt_details_owner_read
  on public.cash_book_receipt_details for select to authenticated
  using (public.cash_book_can_read_v1(company_id));
revoke all on table public.cash_book_receipt_details from public, anon, authenticated, service_role;
grant select on table public.cash_book_receipt_details to authenticated;

create function public.cash_book_guard_receipt_details_immutable()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Cash-book receipt details are append-only; attach a new linked receipt record' using errcode = '55000';
end;
$function$;
create trigger cash_book_receipt_details_immutable
before update or delete on public.cash_book_receipt_details
for each row execute function public.cash_book_guard_receipt_details_immutable();
revoke all on function public.cash_book_guard_receipt_details_immutable() from public, anon, authenticated;

create function public.cash_book_attach_receipt_v2(
  p_company_id uuid,
  p_register_id uuid,
  p_entry_id uuid,
  p_storage_path text,
  p_original_filename text,
  p_content_type text,
  p_size_bytes bigint,
  p_idempotency_key text,
  p_receipt_date date,
  p_external_receipt_number text,
  p_receipt_description text,
  p_supersedes_receipt_id uuid default null,
  p_change_reason text default null
)
returns table (receipt_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  attached public.cash_book_receipt_attachments%rowtype;
  prior public.cash_book_receipt_details%rowtype;
  receipt uuid;
  saved_path text;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  if p_receipt_date is null
    or (p_external_receipt_number is not null and length(btrim(p_external_receipt_number)) not between 1 and 120)
    or p_receipt_description is null or length(btrim(p_receipt_description)) not between 1 and 1000
    or (p_supersedes_receipt_id is null and p_change_reason is not null)
    or (p_supersedes_receipt_id is not null and length(btrim(coalesce(p_change_reason, ''))) not between 1 and 1000) then
    raise exception 'Invalid cash-book receipt details' using errcode = '22023';
  end if;

  -- The existing v1 upload RPC locks the register and validates the private
  -- object, workspace, entry, MIME metadata and idempotency key.
  select result.receipt_id, result.storage_path into receipt, saved_path
  from public.cash_book_attach_receipt_v1(
    p_company_id, p_register_id, p_entry_id, p_storage_path, p_original_filename,
    p_content_type, p_size_bytes, p_idempotency_key
  ) as result;
  select a.* into attached from public.cash_book_receipt_attachments a
  where a.company_id = p_company_id and a.register_id = p_register_id and a.id = receipt
  for update;
  if not found then raise exception 'Receipt attachment was not persisted' using errcode = 'P0002'; end if;

  select d.* into prior from public.cash_book_receipt_details d
  where d.receipt_id = receipt for update;
  if found then
    if prior.entry_id = p_entry_id and prior.receipt_date = p_receipt_date
      and prior.external_receipt_number is not distinct from nullif(btrim(p_external_receipt_number), '')
      and prior.receipt_description = btrim(p_receipt_description)
      and prior.supersedes_receipt_id is not distinct from p_supersedes_receipt_id
      and prior.change_reason is not distinct from nullif(btrim(p_change_reason), '')
      and prior.created_by = actor_id then
      return query select receipt, saved_path;
      return;
    end if;
    raise exception 'Receipt idempotency key was reused with different document details' using errcode = '23505';
  end if;

  if p_supersedes_receipt_id is not null then
    perform 1 from public.cash_book_receipt_attachments a
    where a.company_id = p_company_id and a.register_id = p_register_id
      and a.entry_id = p_entry_id and a.id = p_supersedes_receipt_id
    for update;
    if not found then raise exception 'Receipt to supersede must belong to this posting' using errcode = 'P0002'; end if;
    if exists (select 1 from public.cash_book_receipt_details d
      where d.company_id = p_company_id and d.register_id = p_register_id
        and d.supersedes_receipt_id = p_supersedes_receipt_id) then
      raise exception 'Receipt was already superseded; link to the current document instead' using errcode = '23505';
    end if;
  end if;

  insert into public.cash_book_receipt_details (
    receipt_id, company_id, register_id, entry_id, receipt_date, external_receipt_number,
    receipt_description, supersedes_receipt_id, change_reason, created_by
  ) values (
    receipt, p_company_id, p_register_id, p_entry_id, p_receipt_date,
    nullif(btrim(p_external_receipt_number), ''), btrim(p_receipt_description),
    p_supersedes_receipt_id, nullif(btrim(p_change_reason), ''), actor_id
  );
  return query select receipt, saved_path;
end;
$function$;

revoke all on function public.cash_book_attach_receipt_v2(uuid,uuid,uuid,text,text,text,bigint,text,date,text,text,uuid,text)
  from public, anon, authenticated;
grant execute on function public.cash_book_attach_receipt_v2(uuid,uuid,uuid,text,text,text,bigint,text,date,text,text,uuid,text)
  to authenticated;

comment on table public.cash_book_receipt_details is
  'Immutable date and descriptive metadata for a private cash-book receipt attachment, including explicit external document number and superseding history.';
comment on function public.cash_book_attach_receipt_v2(uuid,uuid,uuid,text,text,text,bigint,text,date,text,text,uuid,text) is
  'Adds one private receipt and immutable document metadata; multiple documents are allowed and replacements append a linked successor without deleting history.';

commit;
