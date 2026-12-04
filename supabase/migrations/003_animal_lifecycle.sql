-- Additive animal lifecycle support. Existing ACTIVE/INACTIVE behavior remains
-- in cows.status; lifecycle_status carries sale/death/transfer state separately.

alter table public.cows
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists sex text not null default 'female',
  add column if not exists category text not null default 'cow',
  add column if not exists tag_number text,
  add column if not exists lifecycle_status text not null default 'active',
  add column if not exists reproductive_status text not null default 'open',
  add column if not exists lactation_status text not null default 'not_applicable',
  add column if not exists dam_id uuid references public.cows(id) on delete set null,
  add column if not exists sire_id uuid references public.cows(id) on delete set null,
  add column if not exists sire_name text,
  add column if not exists source text not null default 'other',
  add column if not exists weaned_at date,
  add column if not exists status_changed_at timestamptz;

update public.cows set tag_number = ear_tag where tag_number is null;

alter table public.cows
  alter column tag_number set not null,
  add constraint cows_sex_check check (sex in ('female', 'male')),
  add constraint cows_category_check check (category in ('calf', 'heifer', 'cow', 'bull', 'steer')),
  add constraint cows_lifecycle_status_check check (lifecycle_status in ('active', 'sold', 'dead', 'culled', 'transferred')),
  add constraint cows_reproductive_status_check check (reproductive_status in ('open', 'served', 'pregnant', 'dry', 'fresh')),
  add constraint cows_lactation_status_check check (lactation_status in ('milking', 'dry', 'not_applicable')),
  add constraint cows_source_check check (source in ('born_on_farm', 'purchased', 'other')),
  add constraint cows_dam_not_self check (dam_id is null or dam_id <> id),
  add constraint cows_sire_not_self check (sire_id is null or sire_id <> id);

create unique index if not exists cows_farm_tag_number_key on public.cows (farm_id, tag_number);
create index if not exists cows_farm_category_idx on public.cows (farm_id, category, lifecycle_status);
create index if not exists cows_farm_reproductive_idx on public.cows (farm_id, reproductive_status);

create or replace function public.sync_cow_tag_number()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.tag_number is null or new.tag_number = '' then new.tag_number := new.ear_tag; end if;
  elsif new.ear_tag is distinct from old.ear_tag then
    new.tag_number := new.ear_tag;
  elsif new.tag_number is distinct from old.tag_number then
    new.ear_tag := new.tag_number;
  end if;
  return new;
end $$;

drop trigger if exists cows_sync_tag_number on public.cows;
create trigger cows_sync_tag_number
  before insert or update of ear_tag, tag_number on public.cows
  for each row execute function public.sync_cow_tag_number();

drop trigger if exists cows_set_updated_at on public.cows;
create trigger cows_set_updated_at
  before update on public.cows
  for each row execute function public.set_updated_at();

create or replace function public.validate_cow_parentage()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sex = 'female' and new.category in ('bull', 'steer') then
    raise exception 'Female animals cannot be registered as bulls or steers.' using errcode = '23514';
  end if;
  if new.sex = 'male' and new.category in ('cow', 'heifer') then
    raise exception 'Male animals cannot be registered as cows or heifers.' using errcode = '23514';
  end if;
  if new.sex = 'male' and new.lactation_status = 'milking' then
    raise exception 'Male animals cannot have a milking status.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.sex is distinct from old.sex and exists (
    select 1 from public.cows child where child.dam_id = new.id and new.sex <> 'female'
  ) then raise exception 'An animal recorded as a dam must remain female.' using errcode = '23514'; end if;
  if tg_op = 'UPDATE' and new.sex is distinct from old.sex and exists (
    select 1 from public.cows child where child.sire_id = new.id and new.sex <> 'male'
  ) then raise exception 'An animal recorded as a sire must remain male.' using errcode = '23514'; end if;
  if new.dam_id is not null and not exists (
    select 1 from public.cows p where p.id = new.dam_id and p.farm_id = new.farm_id and p.sex = 'female'
  ) then raise exception 'Dam must be a female animal from this farm.' using errcode = '23514'; end if;
  if new.sire_id is not null and not exists (
    select 1 from public.cows p where p.id = new.sire_id and p.farm_id = new.farm_id and p.sex = 'male'
  ) then raise exception 'Sire must be a male animal from this farm.' using errcode = '23514'; end if;
  return new;
end $$;

drop trigger if exists cows_validate_parentage on public.cows;
create trigger cows_validate_parentage
  before insert or update of dam_id, sire_id, farm_id, sex, category, lactation_status on public.cows
  for each row execute function public.validate_cow_parentage();

create table if not exists public.animal_events (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  animal_id uuid not null references public.cows(id) on delete restrict,
  event_type text not null check (event_type in ('birth', 'purchase', 'sale', 'death', 'culled', 'transfer_out')),
  event_date date not null,
  amount numeric(12,2) check (amount is null or amount >= 0),
  counterparty text,
  counterparty_phone text,
  cause text,
  weight_kg numeric(8,2) check (weight_kg is null or weight_kg > 0),
  payment_status text not null default 'unpaid' check (payment_status in ('paid', 'partial', 'unpaid')),
  notes text,
  previous_lifecycle_status text not null,
  previous_legacy_status text not null,
  previous_status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists animal_events_farm_date_idx on public.animal_events (farm_id, event_date desc);
create index if not exists animal_events_animal_date_idx on public.animal_events (animal_id, event_date desc);

alter table public.animal_events enable row level security;
revoke all on public.animal_events from anon;
revoke insert, update, delete on public.animal_events from authenticated;
drop policy if exists animal_events_select_own on public.animal_events;
create policy animal_events_select_own on public.animal_events
  for select to authenticated using (public.owns_farm(farm_id));

drop trigger if exists animal_events_set_updated_at on public.animal_events;
create trigger animal_events_set_updated_at
  before update on public.animal_events
  for each row execute function public.set_updated_at();

create or replace function public.record_animal_event(p_event jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_cow public.cows%rowtype;
  v_type text := p_event ->> 'event_type';
  v_date date := (p_event ->> 'event_date')::date;
  v_id uuid;
begin
  select c.* into v_cow
  from public.cows c
  join public.farms f on f.id = c.farm_id
  where c.id = (p_event ->> 'animal_id')::uuid and f.owner_id = auth.uid();
  if not found then raise exception 'Animal not found on your farm.' using errcode = '42501'; end if;
  if v_type not in ('birth', 'purchase', 'sale', 'death', 'culled', 'transfer_out') then
    raise exception 'Choose a valid animal event.' using errcode = '22023';
  end if;
  if v_date > current_date then raise exception 'Event date cannot be in the future.' using errcode = '23514'; end if;
  if (v_cow.lifecycle_status <> 'active' or v_cow.status <> 'ACTIVE') and v_type in ('sale', 'death', 'culled', 'transfer_out') then
    raise exception 'Only active animals can be marked sold, dead, culled or transferred.' using errcode = '23514';
  end if;

  insert into public.animal_events (
    farm_id, animal_id, event_type, event_date, amount, counterparty,
    counterparty_phone, cause, weight_kg, payment_status, notes,
    previous_lifecycle_status, previous_legacy_status, previous_status_changed_at
  ) values (
    v_cow.farm_id, v_cow.id, v_type, v_date,
    nullif(p_event ->> 'amount', '')::numeric,
    nullif(btrim(p_event ->> 'counterparty'), ''),
    nullif(btrim(p_event ->> 'counterparty_phone'), ''),
    nullif(btrim(p_event ->> 'cause'), ''),
    nullif(p_event ->> 'weight_kg', '')::numeric,
    coalesce(nullif(p_event ->> 'payment_status', ''), 'unpaid'),
    nullif(btrim(p_event ->> 'notes'), ''),
    v_cow.lifecycle_status, v_cow.status, v_cow.status_changed_at
  ) returning id into v_id;

  if v_type in ('sale', 'death', 'culled', 'transfer_out') then
    update public.cows
    set lifecycle_status = case v_type
          when 'sale' then 'sold'
          when 'death' then 'dead'
          when 'culled' then 'culled'
          else 'transferred'
        end,
        status = 'INACTIVE',
        status_changed_at = v_date::timestamptz
    where id = v_cow.id;
  end if;
  return v_id;
end $$;

create or replace function public.undo_animal_event(p_event_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event public.animal_events%rowtype;
begin
  select e.* into v_event
  from public.animal_events e
  join public.farms f on f.id = e.farm_id
  where e.id = p_event_id and e.deleted_at is null and f.owner_id = auth.uid()
  for update;
  if not found then raise exception 'Event not found on your farm.' using errcode = '42501'; end if;
  if v_event.created_at < now() - interval '24 hours' then raise exception 'This event can only be undone within 24 hours.' using errcode = '23514'; end if;

  if v_event.event_type in ('sale', 'death', 'culled', 'transfer_out') then
    if exists (
      select 1 from public.animal_events e
      where e.animal_id = v_event.animal_id and e.deleted_at is null
        and e.created_at > v_event.created_at
    ) then raise exception 'A later event exists for this animal, so this event cannot be undone.' using errcode = '23514'; end if;
    update public.cows
    set lifecycle_status = v_event.previous_lifecycle_status,
        status = v_event.previous_legacy_status,
    status_changed_at = v_event.previous_status_changed_at
    where id = v_event.animal_id and farm_id = v_event.farm_id;
  end if;
  update public.animal_events set deleted_at = now() where id = v_event.id;
end $$;

create or replace function public.seed_lifecycle_sample_data(p_farm_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.farms where id = p_farm_id and owner_id = auth.uid()) then
    raise exception 'Farm not found for this account.' using errcode = '42501';
  end if;

  insert into public.cows (
    farm_id, name, ear_tag, breed, date_of_birth, weight, status, is_sample, notes,
    sex, category, reproductive_status, lactation_status, source, dam_id
  )
  select p_farm_id, sample.name, sample.tag, sample.breed, sample.dob, sample.weight,
         'ACTIVE', true, 'Sample data', sample.sex, sample.category,
         sample.reproductive_status, sample.lactation_status, 'born_on_farm',
         (select c.id from public.cows c where c.farm_id = p_farm_id and c.ear_tag = sample.dam_tag)
  from (values
    ('Wanjiku', 'C006', 'Friesian', date '2024-02-18', 185::numeric, 'female', 'heifer', 'open', 'not_applicable', 'C001'),
    ('Baraka',  'C007', 'Ayrshire', date '2025-01-12',  82::numeric, 'male',   'calf',   'open', 'not_applicable', 'C002'),
    ('Nia',     'C008', 'Jersey',   date '2025-03-26',  74::numeric, 'female', 'calf',   'open', 'not_applicable', 'C003'),
    ('Kito',    'C009', 'Friesian', date '2024-09-04', 145::numeric, 'male',   'calf',   'open', 'not_applicable', 'C001'),
    ('Zawadi',  'C010', 'Guernsey', date '2023-10-19', 310::numeric, 'female', 'heifer', 'open', 'not_applicable', 'C004'),
    ('Malaika', 'C011', 'Friesian', date '2024-05-08', 205::numeric, 'female', 'heifer', 'open', 'not_applicable', 'C002'),
    ('Simba',   'C012', 'Ayrshire', date '2022-07-14', 610::numeric, 'male',   'bull',   'open', 'not_applicable', 'C001')
  ) as sample(name, tag, breed, dob, weight, sex, category, reproductive_status, lactation_status, dam_tag)
  on conflict (farm_id, ear_tag) do nothing;
end $$;

create or replace function public.load_sample_data(p_today date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare v_farm uuid;
begin
  select id into v_farm from public.farms where owner_id = auth.uid();
  if v_farm is null then raise exception 'No farm found for this account.'; end if;
  perform public.seed_sample_data_for_farm(v_farm, p_today);
  perform public.seed_lifecycle_sample_data(v_farm);
end $$;

create or replace function public.clear_sample_data()
returns integer language plpgsql security definer set search_path = public as $$
declare v_farm uuid; v_deleted integer;
begin
  select id into v_farm from public.farms where owner_id = auth.uid();
  if v_farm is null then raise exception 'No farm found for this account.'; end if;

  delete from public.milk_records where farm_id = v_farm and is_sample = true;
  get diagnostics v_deleted = row_count;

  delete from public.animal_events e
  using public.cows c
  where e.animal_id = c.id and c.farm_id = v_farm and c.is_sample = true
    and not exists (select 1 from public.milk_records m where m.cow_id = c.id);

  delete from public.cows c
  where c.farm_id = v_farm and c.is_sample = true
    and not exists (select 1 from public.milk_records m where m.cow_id = c.id);
  return v_deleted;
end $$;

revoke execute on function public.record_animal_event(jsonb), public.undo_animal_event(uuid) from public, anon;
grant execute on function public.record_animal_event(jsonb), public.undo_animal_event(uuid) to authenticated;
revoke execute on function public.seed_lifecycle_sample_data(uuid) from public, anon, authenticated;
grant execute on function public.load_sample_data(date) to authenticated;
revoke execute on function public.clear_sample_data() from public, anon;
grant execute on function public.clear_sample_data() to authenticated;
