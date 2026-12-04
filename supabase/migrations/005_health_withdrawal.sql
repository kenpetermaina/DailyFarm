-- Withdrawal tracking is stored on the existing health record. No expenses
-- schema changes are made here.
alter table public.health_records
  add column if not exists withdrawal_until date;

create index if not exists health_records_farm_withdrawal_idx
  on public.health_records (farm_id, withdrawal_until)
  where withdrawal_until is not null;
