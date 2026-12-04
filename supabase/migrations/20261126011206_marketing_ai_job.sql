alter table public.marketing_ai_runs add column job text check (char_length(job) <= 200);
