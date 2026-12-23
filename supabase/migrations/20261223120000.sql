-- Server-only fixed-window limiter for authenticated sensitive actions.
begin;
create table public.account_security_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('email_change')),
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0),
  primary key (user_id, action, window_start)
);
alter table public.account_security_rate_limits enable row level security;
revoke all on public.account_security_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.account_security_rate_limits to service_role;
create function public.consume_account_security_limit(uid uuid, operation text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare slot timestamptz := date_trunc('hour', now()); total integer;
begin
  if uid is null or operation <> 'email_change' then return false; end if;
  insert into public.account_security_rate_limits(user_id, action, window_start, attempts)
    values (uid, operation, slot, 1)
    on conflict (user_id, action, window_start) do update
    set attempts = least(public.account_security_rate_limits.attempts + 1, 1000)
    returning attempts into total;
  return total <= 5;
end;
$$;
revoke all on function public.consume_account_security_limit(uuid,text) from public, anon, authenticated;
grant execute on function public.consume_account_security_limit(uuid,text) to service_role;
commit;
