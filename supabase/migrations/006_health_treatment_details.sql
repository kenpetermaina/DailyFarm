alter table public.health_records
  add column if not exists medicine text,
  add column if not exists dosage text,
  add column if not exists route text,
  add column if not exists withdrawal_days integer not null default 0,
  add column if not exists attachment_url text,
  add column if not exists notes text;

alter table public.health_records
  add constraint health_records_withdrawal_days_check
  check (withdrawal_days >= 0);
