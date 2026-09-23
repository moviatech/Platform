alter table public.reservations add column if not exists insurance_onsite_photos text[] not null default '{}';
