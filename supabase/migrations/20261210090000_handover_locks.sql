create table public.handover_locks (
  reservation_id uuid primary key references public.reservations (id) on delete cascade,
  locked_by uuid,
  locked_until timestamptz not null
);

alter table public.handover_locks enable row level security;

create function public.claim_handover(p_reservation_id uuid, p_user_id uuid, p_seconds integer) returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    insert into public.handover_locks (reservation_id, locked_by, locked_until)
    values (p_reservation_id, p_user_id, now() + make_interval(secs => p_seconds))
    on conflict (reservation_id) do update set locked_by = excluded.locked_by, locked_until = excluded.locked_until
    where public.handover_locks.locked_until < now()
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.claim_handover(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_handover(uuid, uuid, integer) to service_role;

create table public.work_locks (
  kind text not null check (kind in ('handover', 'prep')),
  entity_id uuid not null,
  holder uuid not null,
  holder_name text not null,
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  primary key (kind, entity_id)
);

alter table public.work_locks enable row level security;

create function public.enter_work(p_kind text, p_entity_id uuid, p_user_id uuid, p_name text, p_take boolean, p_seconds integer)
returns table (lock_holder uuid, lock_name text, lock_started timestamptz, lock_seen timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.work_locks as w (kind, entity_id, holder, holder_name)
  values (p_kind, p_entity_id, p_user_id, p_name)
  on conflict (kind, entity_id) do update
    set holder = excluded.holder,
        holder_name = excluded.holder_name,
        started_at = case when w.holder = excluded.holder then w.started_at else now() end,
        seen_at = now()
    where w.holder = excluded.holder or p_take or w.seen_at < now() - make_interval(secs => p_seconds);
  return query select w.holder, w.holder_name, w.started_at, w.seen_at from public.work_locks w where w.kind = p_kind and w.entity_id = p_entity_id;
end;
$$;

revoke all on function public.enter_work(text, uuid, uuid, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.enter_work(text, uuid, uuid, text, boolean, integer) to service_role;
