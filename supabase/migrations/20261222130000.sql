-- Personal security notifications. Apply only after reviewing Auth trigger permissions.
begin;
create table public.account_security_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event in ('email_requested','email_completed','password_changed',
    'recovery_requested','recovery_approved','recovery_rejected','recovery_completed',
    'identity_connected','identity_disconnected')),
  locale text not null default 'en',
  recipient text not null,
  source_key text unique,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  delivered_at timestamptz,
  provider_id text,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz
);
alter table public.account_security_notifications enable row level security;
revoke all on public.account_security_notifications from public, anon, authenticated;
grant select, insert, update on public.account_security_notifications to service_role;
create index account_security_delivery_due on public.account_security_notifications(next_attempt_at)
  where delivered_at is null;

create function public.capture_account_security_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare kind text; recipient_email text; lang text;
begin
  if tg_table_schema = 'auth' and tg_table_name = 'users' then
    recipient_email := new.email;
    lang := coalesce(new.raw_user_meta_data->>'locale', 'en');
    if old.email is distinct from new.email and old.email is not null then
      kind := 'email_completed';
      recipient_email := old.email;
      if recipient_email is not null then
        insert into public.account_security_notifications(user_id,event,recipient,locale)
          values (new.id,kind,recipient_email,lang);
      end if;
    end if;
    if coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change then
      kind := 'email_requested';
    elsif old.encrypted_password is distinct from new.encrypted_password and coalesce(old.encrypted_password,'') <> '' then
      kind := 'password_changed';
    else
      return new;
    end if;
    recipient_email := new.email;
    if recipient_email is not null then
      insert into public.account_security_notifications(user_id,event,recipient,locale)
        values (new.id,kind,recipient_email,lang);
    end if;
    return new;
  end if;
  return new;
end;
$$;
revoke all on function public.capture_account_security_change() from public, anon, authenticated;
create trigger account_security_auth_change after update of email, email_change, encrypted_password on auth.users
  for each row execute function public.capture_account_security_change();

create function public.capture_account_security_recovery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare kind text; recipient_email text; lang text;
begin
  if new.target_user_id is null then return new; end if;
  if tg_op = 'INSERT' then kind := 'recovery_requested';
  elsif new.status is distinct from old.status and new.status in ('approved','rejected','completed') then
    kind := 'recovery_' || new.status;
  else return new; end if;
  select u.email, coalesce(u.raw_user_meta_data->>'locale','en') into recipient_email, lang
    from auth.users u where u.id = new.target_user_id;
  if recipient_email is not null then
    insert into public.account_security_notifications(user_id,event,recipient,locale,source_key)
      values (new.target_user_id,kind,recipient_email,lang,new.id::text || ':' || kind)
      on conflict (source_key) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.capture_account_security_recovery() from public, anon, authenticated;
create trigger account_security_recovery after insert or update of status on public.account_recovery_cases
  for each row execute function public.capture_account_security_recovery();

create function public.capture_account_security_identity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid; kind text; recipient_email text; lang text;
begin
  if tg_op = 'INSERT' then
    uid := new.user_id;
    if new.provider not in ('google','facebook') or not exists (
      select 1 from auth.identities i where i.user_id = uid and i.id <> new.id
    ) then return new; end if;
    kind := 'identity_connected';
  else
    uid := old.user_id;
    if old.provider not in ('google','facebook') then return old; end if;
    kind := 'identity_disconnected';
  end if;
  select u.email, coalesce(u.raw_user_meta_data->>'locale','en') into recipient_email, lang
    from auth.users u where u.id = uid;
  if recipient_email is not null then
    insert into public.account_security_notifications(user_id,event,recipient,locale)
      values (uid,kind,recipient_email,lang);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.capture_account_security_identity() from public, anon, authenticated;
create trigger account_security_identity after insert or delete on auth.identities
  for each row execute function public.capture_account_security_identity();

-- Claiming is atomic; a crashed worker can retry after the lease expires.
create function public.claim_account_security_notifications() returns setof public.account_security_notifications
language sql security definer set search_path = '' as $$
  update public.account_security_notifications n set lease_until = now() + interval '5 minutes', attempts = n.attempts + 1
  where n.id in (select q.id from public.account_security_notifications q
    where q.delivered_at is null and q.attempts < 5 and q.next_attempt_at <= now()
      and (q.lease_until is null or q.lease_until < now())
    order by q.created_at for update skip locked limit 10)
  returning n.*;
$$;
revoke all on function public.claim_account_security_notifications() from public, anon, authenticated;
grant execute on function public.claim_account_security_notifications() to service_role;
commit;
