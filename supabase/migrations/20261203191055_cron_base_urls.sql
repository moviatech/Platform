create or replace function public.movia_base(target text)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(rtrim((select decrypted_secret from vault.decrypted_secrets where name = target || '_base_url' limit 1), '/'), ''),
    case target
      when 'api' then 'https://api.moviatech.ai'
      when 'ops' then 'https://ops.moviatech.ai'
      when 'account' then 'https://account.moviatech.ai'
      when 'website' then 'https://www.moviatech.ai'
    end
  );
$$;

revoke all on function public.movia_base(text) from public, anon, authenticated;

select cron.schedule(
  'movia-tick',
  '7 * * * *',
  $job$
  select net.http_post(
    url := public.movia_base('api') || '/internal/tick',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-internal-key', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'internal_tick_key' limit 1), '')
    )
  );
  $job$
);

select cron.schedule(
  'movia-finance',
  '23 * * * *',
  $job$
  select net.http_post(
    url := public.movia_base('api') || '/internal/finance/tick',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-internal-key', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'internal_tick_key' limit 1), '')
    ),
    timeout_milliseconds := 55000
  );
  $job$
);

select cron.schedule(
  'movia-marketing-google-sync',
  '17 11 * * *',
  $job$
  select net.http_post(
    url := public.movia_base('api') || '/internal/marketing/sync',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-internal-key', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'internal_tick_key' limit 1), '')
    ),
    timeout_milliseconds := 25000
  );
  $job$
);

select cron.schedule(
  'movia-marketing-weekly-brief',
  '10 15 * * 3',
  $job$
  select net.http_post(
    url := public.movia_base('api') || '/internal/marketing/brief',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-internal-key', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'internal_tick_key' limit 1), '')
    ),
    timeout_milliseconds := 25000
  );
  $job$
);

select cron.schedule(
  'movia-warm',
  '*/4 * * * *',
  $job$
  select net.http_get(url := public.movia_base('api') || '/health');
  select net.http_get(url := public.movia_base('ops') || '/login');
  select net.http_get(url := public.movia_base('account') || '/login');
  select net.http_get(url := public.movia_base('website') || '/sitemap.xml', timeout_milliseconds := 10000);
  $job$
);
