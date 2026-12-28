-- Optional wall-clock time on the business date, not an audit instant.
begin;
alter table public.incomes add column transaction_time time(0) without time zone
  check (transaction_time < time '24:00');
alter table public.expenses add column transaction_time time(0) without time zone
  check (transaction_time < time '24:00');
commit;
