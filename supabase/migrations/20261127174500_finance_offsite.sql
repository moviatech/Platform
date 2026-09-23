create table public.fin_offsite_copies (
  bucket text not null check (bucket in ('expense-receipts', 'finance-documents')),
  path text not null check (char_length(path) between 1 and 500),
  r2_key text not null unique check (char_length(r2_key) between 1 and 600),
  size_bytes bigint not null check (size_bytes >= 0),
  md5 text not null check (md5 ~ '^[0-9a-f]{32}$'),
  copied_at timestamptz not null default now(),
  primary key (bucket, path)
);

alter table public.fin_offsite_copies enable row level security;
revoke all on table public.fin_offsite_copies from public, anon, authenticated, service_role;
grant select, insert, delete on table public.fin_offsite_copies to service_role;
