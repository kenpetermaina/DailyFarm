-- Roll back migration 003. This removes lifecycle columns and animal events.
-- Export animal_events before running this file if those recorded events must be kept.

drop trigger if exists cows_sync_tag_number on public.cows;
drop trigger if exists cows_set_updated_at on public.cows;
drop trigger if exists cows_validate_parentage on public.cows;
drop function if exists public.record_animal_event(jsonb);
drop function if exists public.undo_animal_event(uuid);
drop function if exists public.sync_cow_tag_number();
drop function if exists public.validate_cow_parentage();

create or replace function public.load_sample_data(p_today date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare v_farm uuid;
begin
  select id into v_farm from public.farms where owner_id = auth.uid();
  if v_farm is null then raise exception 'No farm found for this account.'; end if;
  perform public.seed_sample_data_for_farm(v_farm, p_today);
end $$;

create or replace function public.clear_sample_data()
returns integer language plpgsql security definer set search_path = public as $$
declare v_farm uuid; v_deleted integer;
begin
  select id into v_farm from public.farms where owner_id = auth.uid();
  if v_farm is null then raise exception 'No farm found for this account.'; end if;

  delete from public.milk_records where farm_id = v_farm and is_sample = true;
  get diagnostics v_deleted = row_count;

  delete from public.cows c
   where c.farm_id = v_farm and c.is_sample = true
     and not exists (select 1 from public.milk_records m where m.cow_id = c.id);
  return v_deleted;
end $$;
drop function if exists public.seed_lifecycle_sample_data(uuid);

drop table if exists public.animal_events;

alter table public.cows
  drop constraint if exists cows_sex_check,
  drop constraint if exists cows_category_check,
  drop constraint if exists cows_lifecycle_status_check,
  drop constraint if exists cows_reproductive_status_check,
  drop constraint if exists cows_lactation_status_check,
  drop constraint if exists cows_source_check,
  drop constraint if exists cows_dam_not_self,
  drop constraint if exists cows_sire_not_self;

alter table public.cows
  drop column if exists updated_at,
  drop column if exists sex,
  drop column if exists category,
  drop column if exists tag_number,
  drop column if exists lifecycle_status,
  drop column if exists reproductive_status,
  drop column if exists lactation_status,
  drop column if exists dam_id,
  drop column if exists sire_id,
  drop column if exists sire_name,
  drop column if exists source,
  drop column if exists weaned_at,
  drop column if exists status_changed_at;
