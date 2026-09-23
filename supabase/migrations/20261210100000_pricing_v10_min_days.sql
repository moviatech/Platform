insert into public.pricing_configs (version, effective_from, data)
select 10, now(), data || '{"minRentalDays": 3}'::jsonb
from public.pricing_configs
where version = 9
on conflict (version) do nothing;
