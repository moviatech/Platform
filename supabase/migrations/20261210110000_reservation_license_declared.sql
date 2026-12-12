alter table public.reservations add column license_kind_declared text check (license_kind_declared in ('US', 'INTERNATIONAL', 'TRANSLATED'));
