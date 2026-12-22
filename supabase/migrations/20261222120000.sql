-- Private review records. No self-service writes or Auth identity changes.
begin;

create table public.account_recovery_reviewers (
  user_id uuid primary key references auth.users(id) on delete restrict,
  can_approve boolean not null default false,
  enabled boolean not null default true
);
alter table public.account_recovery_reviewers enable row level security;
revoke all on public.account_recovery_reviewers from public, anon, authenticated;
grant select on public.account_recovery_reviewers to service_role;

create table public.account_recovery_cases (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid references auth.users(id) on delete restrict,
  registered_email text not null,
  contact_email text not null,
  reason text not null check (reason in ('lost_email','lost_provider','compromise','other')),
  description text not null check (length(description) between 1 and 2000),
  status text not null default 'submitted' check (status in (
    'submitted','under_review','verification_required','approved','rejected','completed','expired','cancelled'
  )),
  contact_verified_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.account_recovery_cases enable row level security;
revoke all on public.account_recovery_cases from public, anon, authenticated;
grant select, insert, update on public.account_recovery_cases to service_role;

create table public.account_recovery_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.account_recovery_cases(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete restrict,
  event text not null,
  review_note text not null check (length(review_note) between 1 and 2000),
  created_at timestamptz not null default now()
);
alter table public.account_recovery_events enable row level security;
revoke all on public.account_recovery_events from public, anon, authenticated, service_role;
grant select, insert on public.account_recovery_events to service_role;
create function public.guard_account_recovery_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Recovery audit events are immutable' using errcode = '55000';
end;
$$;
revoke all on function public.guard_account_recovery_event() from public, anon, authenticated;
create trigger account_recovery_events_immutable before update or delete
on public.account_recovery_events for each row execute function public.guard_account_recovery_event();
commit;
