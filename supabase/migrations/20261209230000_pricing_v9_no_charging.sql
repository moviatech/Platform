insert into public.pricing_configs (version, effective_from, data)
select 9, now(), jsonb_set(data, '{addOns}', coalesce((select jsonb_agg(item) from jsonb_array_elements(data -> 'addOns') as item where item ->> 'id' <> 'charging'), '[]'::jsonb))
from public.pricing_configs
where version = 8
on conflict (version) do nothing;
