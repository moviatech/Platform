alter table public.staff_members add column notifications_read_at timestamptz;

create table public.staff_notification_reads (
  user_id uuid not null references public.staff_members (user_id) on delete cascade,
  notification_id uuid not null references public.notifications (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, notification_id)
);

create index staff_notification_reads_notification_idx on public.staff_notification_reads (notification_id);

alter table public.staff_notification_reads enable row level security;
grant all on public.staff_notification_reads to service_role;

create table public.staff_threads (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ALL', 'LOCATION', 'DIRECT')),
  location_id uuid references public.locations (id) on delete cascade,
  members uuid[],
  direct_key text unique,
  last_message_at timestamptz,
  last_message_preview text,
  last_sender_id uuid,
  last_sender_name text,
  created_at timestamptz not null default now(),
  check ((kind = 'LOCATION') = (location_id is not null)),
  check ((kind = 'DIRECT') = (direct_key is not null)),
  check (kind <> 'DIRECT' or cardinality(members) = 2)
);

create unique index staff_threads_all_idx on public.staff_threads (kind) where kind = 'ALL';
create unique index staff_threads_location_idx on public.staff_threads (location_id) where kind = 'LOCATION';
create index staff_threads_members_idx on public.staff_threads using gin (members);

create table public.staff_chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.staff_threads (id) on delete cascade,
  sender_id uuid references public.staff_members (user_id) on delete set null,
  sender_name text not null,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index staff_chat_messages_thread_idx on public.staff_chat_messages (thread_id, created_at desc);

create table public.staff_thread_reads (
  thread_id uuid not null references public.staff_threads (id) on delete cascade,
  user_id uuid not null references public.staff_members (user_id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);

create index staff_thread_reads_user_idx on public.staff_thread_reads (user_id);

alter table public.staff_threads enable row level security;
alter table public.staff_chat_messages enable row level security;
alter table public.staff_thread_reads enable row level security;
grant all on public.staff_threads to service_role;
grant all on public.staff_chat_messages to service_role;
grant all on public.staff_thread_reads to service_role;

insert into public.staff_threads (kind) values ('ALL');
insert into public.staff_threads (kind, location_id) select 'LOCATION', id from public.locations;

create function public.staff_thread_for_location() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.staff_threads (kind, location_id) values ('LOCATION', new.id) on conflict do nothing;
  return new;
end;
$$;

revoke all on function public.staff_thread_for_location() from public, anon, authenticated;

create trigger locations_staff_thread after insert on public.locations for each row execute function public.staff_thread_for_location();

create function public.staff_notification_unread(p_user uuid, p_locations uuid[], p_kinds text[]) returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.notifications n
  where n.audience = 'STAFF'
    and n.read_at is null
    and (p_locations is null or n.location_id = any (p_locations))
    and (p_kinds is null or n.kind = any (p_kinds))
    and n.created_at > (select coalesce(m.notifications_read_at, m.created_at) from public.staff_members m where m.user_id = p_user)
    and not exists (select 1 from public.staff_notification_reads r where r.user_id = p_user and r.notification_id = n.id)
$$;

revoke all on function public.staff_notification_unread(uuid, uuid[], text[]) from public, anon, authenticated;
grant execute on function public.staff_notification_unread(uuid, uuid[], text[]) to service_role;

create function public.staff_chat_threads(p_user uuid, p_locations uuid[])
returns table (id uuid, kind text, location_id uuid, members uuid[], last_message_at timestamptz, last_message_preview text, last_sender_id uuid, last_sender_name text, unread integer)
language sql
stable
security definer
set search_path = ''
as $$
  with since as (
    select m.created_at as at from public.staff_members m where m.user_id = p_user
  )
  select t.id, t.kind, t.location_id, t.members, t.last_message_at, t.last_message_preview, t.last_sender_id, t.last_sender_name,
    (
      select count(*)::integer
      from public.staff_chat_messages c
      where c.thread_id = t.id
        and c.sender_id is distinct from p_user
        and c.created_at > coalesce((select r.read_at from public.staff_thread_reads r where r.thread_id = t.id and r.user_id = p_user), (select at from since))
    ) as unread
  from public.staff_threads t
  where exists (select 1 from since)
    and (
      t.kind = 'ALL'
      or (t.kind = 'DIRECT' and p_user = any (t.members))
      or (
        t.kind = 'LOCATION'
        and (p_locations is null or t.location_id = any (p_locations))
        and exists (
          select 1 from public.staff_locations sl
          join public.staff_members sm on sm.user_id = sl.user_id and sm.active
          where sl.location_id = t.location_id
        )
      )
    )
$$;

revoke all on function public.staff_chat_threads(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.staff_chat_threads(uuid, uuid[]) to service_role;
