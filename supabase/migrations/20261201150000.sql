-- PREPARED: private, immutable Kassenbuch receipt attachments.
-- Apply only after 20261201140000.sql in an isolated database.
-- A bucket-scoped restrictive Storage policy blocks direct anon/authenticated
-- access; uploads and short-lived signed reads use authorized server routes.
-- Do not apply to production without separate approval and storage metadata review.

do $preflight$
begin
  if to_regclass('public.cash_book_registers') is null
    or to_regclass('public.cash_book_entries') is null
    or to_regprocedure('public.cash_book_assert_access(uuid,boolean)') is null
    or to_regclass('public.cash_book_period_closures') is null then
    raise exception 'Kassenbuch foundation is incomplete; apply and verify the prerequisite migrations first';
  end if;
  if to_regclass('public.cash_book_receipt_attachments') is not null
    or to_regprocedure('public.cash_book_attach_receipt_v1(uuid,uuid,uuid,text,text,text,bigint,text)') is not null
    or exists (select 1 from storage.buckets where id = 'cash-book-receipts') then
    raise exception 'Kassenbuch receipt objects already exist; inspect schema and storage drift';
  end if;
  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'cash_book_receipts_no_direct_user_access'
  ) then
    raise exception 'Cash-book receipt storage policy already exists; inspect storage policy drift';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class where oid = 'storage.objects'::regclass and relrowsecurity
  ) then
    raise exception 'Supabase Storage object RLS is unavailable; receipt bucket cannot be safely prepared';
  end if;
end;
$preflight$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cash-book-receipts', 'cash-book-receipts', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[]
);

create policy cash_book_receipts_no_direct_user_access
  on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'cash-book-receipts')
  with check (bucket_id <> 'cash-book-receipts');

create table public.cash_book_receipt_attachments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  register_id uuid not null,
  entry_id uuid not null,
  storage_path text not null unique,
  original_filename text not null check (length(btrim(original_filename)) between 1 and 255),
  content_type text not null check (content_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  uploaded_at timestamptz not null default clock_timestamp(),
  uploaded_by uuid not null,
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 180),
  constraint cash_book_receipt_attachments_scope_key unique (company_id, register_id, id),
  constraint cash_book_receipt_attachments_one_per_entry unique (company_id, register_id, entry_id),
  constraint cash_book_receipt_attachments_idempotency_key unique (company_id, register_id, idempotency_key),
  constraint cash_book_receipt_attachments_register_fkey
    foreign key (company_id, register_id)
    references public.cash_book_registers(company_id, id) on delete restrict,
  constraint cash_book_receipt_attachments_entry_fkey
    foreign key (company_id, register_id, entry_id)
    references public.cash_book_entries(company_id, register_id, id) on delete restrict,
  constraint cash_book_receipt_attachments_path_scope check (
    storage_path like company_id::text || '/%' 
    and position('/cash-book/' || register_id::text || '/' || entry_id::text || '/' in storage_path) > 0
  )
);

create index cash_book_receipt_attachments_history
  on public.cash_book_receipt_attachments(company_id, register_id, uploaded_at desc, id desc);

alter table public.cash_book_receipt_attachments enable row level security;
create policy cash_book_receipt_attachments_owner_read
  on public.cash_book_receipt_attachments for select to authenticated
  using (public.cash_book_assert_access(company_id, false));

revoke all on table public.cash_book_receipt_attachments from public, anon, authenticated, service_role;
grant select on table public.cash_book_receipt_attachments to authenticated;

create function public.cash_book_guard_receipt_immutable()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Cash-book receipt attachments are immutable' using errcode = '55000';
end;
$function$;

create trigger cash_book_receipt_attachments_immutable
before update or delete on public.cash_book_receipt_attachments
for each row execute function public.cash_book_guard_receipt_immutable();

create function public.cash_book_attach_receipt_v1(
  p_company_id uuid,
  p_register_id uuid,
  p_entry_id uuid,
  p_storage_path text,
  p_original_filename text,
  p_content_type text,
  p_size_bytes bigint,
  p_idempotency_key text
)
returns table (receipt_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := auth.uid();
  prior public.cash_book_receipt_attachments%rowtype;
  inserted_id uuid;
begin
  perform public.cash_book_assert_access(p_company_id, true);
  perform 1 from public.cash_book_registers r
    where r.company_id = p_company_id and r.id = p_register_id for update;
  if not found then raise exception 'Cash register not found' using errcode = 'P0002'; end if;
  if p_storage_path is null or p_storage_path not like p_company_id::text || '/cash-book/' || p_register_id::text || '/' || p_entry_id::text || '/%'
    or p_original_filename is null or length(btrim(p_original_filename)) not between 1 and 255
    or p_content_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
    or p_size_bytes not between 1 and 10485760
    or p_idempotency_key is null or length(btrim(p_idempotency_key)) not between 1 and 180 then
    raise exception 'Invalid cash-book receipt metadata' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.cash_book_entries e
    where e.company_id = p_company_id and e.register_id = p_register_id and e.id = p_entry_id
  ) then raise exception 'Cash-book entry not found' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from storage.objects o where o.bucket_id = 'cash-book-receipts' and o.name = p_storage_path
  ) then raise exception 'Cash-book receipt object is missing' using errcode = 'P0002'; end if;

  select a.* into prior from public.cash_book_receipt_attachments a
  where a.company_id = p_company_id and a.register_id = p_register_id
    and a.idempotency_key = btrim(p_idempotency_key);
  if found then
    if prior.entry_id = p_entry_id and prior.original_filename = btrim(p_original_filename)
      and prior.content_type = p_content_type and prior.size_bytes = p_size_bytes and prior.uploaded_by = actor_id then
      return query select prior.id, prior.storage_path;
      return;
    end if;
    raise exception 'Receipt idempotency key was reused with different metadata' using errcode = '23505';
  end if;

  insert into public.cash_book_receipt_attachments (
    company_id, register_id, entry_id, storage_path, original_filename,
    content_type, size_bytes, uploaded_by, idempotency_key
  ) values (
    p_company_id, p_register_id, p_entry_id, p_storage_path, btrim(p_original_filename),
    p_content_type, p_size_bytes, actor_id, btrim(p_idempotency_key)
  ) returning id into inserted_id;
  return query select inserted_id, p_storage_path;
end;
$function$;

revoke all on function public.cash_book_guard_receipt_immutable() from public, anon, authenticated;
revoke all on function public.cash_book_attach_receipt_v1(uuid,uuid,uuid,text,text,text,bigint,text) from public, anon, authenticated;
grant execute on function public.cash_book_attach_receipt_v1(uuid,uuid,uuid,text,text,text,bigint,text) to authenticated;

comment on table public.cash_book_receipt_attachments is
  'Private immutable receipt metadata for Kassenbuch entries. Storage objects are served only through authorized server routes.';
comment on function public.cash_book_attach_receipt_v1(uuid,uuid,uuid,text,text,text,bigint,text) is
  'Attaches one verified existing private receipt object to a posted entry in an activated workspace; no replacement or delete path exists.';
