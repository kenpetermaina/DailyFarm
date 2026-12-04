-- One-time data correction for the redesigned Herd page.
-- Run after 003_animal_lifecycle.sql.

update public.cows c
set lactation_status = case
      when c.status = 'ACTIVE'
        and c.lifecycle_status = 'active'
        and c.sex = 'female'
        and exists (
          select 1
          from public.milk_records m
          where m.cow_id = c.id
            and m.farm_id = c.farm_id
            and m.record_date between current_date - 29 and current_date
        )
      then 'milking'
      else 'not_applicable'
    end,
    category = case
      when c.sex = 'female'
        and c.date_of_birth is not null
        and c.date_of_birth <= current_date - interval '12 months'
      then 'cow'
      else c.category
    end;
