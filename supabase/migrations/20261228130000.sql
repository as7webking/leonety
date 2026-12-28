begin;

-- Record transitions only. Legacy created_at/updated_at do not prove a first activation.
create table public.workspace_addon_events (
  event_id bigint generated always as identity primary key,
  company_id uuid not null,
  addon_id text not null,
  enabled boolean not null,
  first_activation boolean not null check (not first_activation or enabled),
  occurred_at timestamptz not null default clock_timestamp(),
  foreign key (company_id, addon_id)
    references public.workspace_addon_activations(company_id, addon_id) on delete cascade
);
create index workspace_addon_events_history on public.workspace_addon_events(company_id, addon_id, event_id);
alter table public.workspace_addon_events enable row level security;
revoke all on public.workspace_addon_events from public, anon, authenticated, service_role;
grant select on public.workspace_addon_events to authenticated, service_role;
create policy read_owned_addon_events on public.workspace_addon_events
  for select to authenticated using (exists (
    select 1 from public.companies c where c.id = company_id and c.owner_id = (select auth.uid())
  ));

create function public.record_workspace_addon_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'INSERT' and new.enabled)
    or (tg_op = 'UPDATE' and old.enabled is distinct from new.enabled) then
    insert into public.workspace_addon_events(company_id, addon_id, enabled, first_activation)
    values (new.company_id, new.addon_id, new.enabled, tg_op = 'INSERT');
  end if;
  return new;
end;
$$;
revoke all on function public.record_workspace_addon_event() from public, anon, authenticated, service_role;
create trigger record_workspace_addon_event after insert or update of enabled
  on public.workspace_addon_activations for each row execute function public.record_workspace_addon_event();

create view public.workspace_addon_lifecycle with (security_invoker = true) as
select a.company_id, a.addon_id, a.enabled,
  max(e.occurred_at) filter (where e.first_activation) as first_activated_at,
  max(e.occurred_at) filter (where e.enabled) as last_activated_at,
  max(e.occurred_at) filter (where not e.enabled) as last_deactivated_at
from public.workspace_addon_activations a
left join public.workspace_addon_events e using (company_id, addon_id)
group by a.company_id, a.addon_id, a.enabled;
revoke all on public.workspace_addon_lifecycle from public, anon, authenticated, service_role;
grant select on public.workspace_addon_lifecycle to authenticated, service_role;

commit;
