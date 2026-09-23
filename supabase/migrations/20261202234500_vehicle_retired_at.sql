alter table public.vehicles add column retired_at timestamptz;

update public.vehicles v
set retired_at = coalesce(
  (
    select max(a.created_at)
    from public.audit_events a
    where a.entity_type = 'vehicle'
      and a.entity_id = v.id::text
      and a.action = 'vehicle.status_changed'
      and a.metadata ->> 'to' = 'OUT_OF_SERVICE'
  ),
  v.updated_at
)
where v.condition = 'OUT_OF_SERVICE';

create or replace function public.vehicle_retired_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.condition = 'OUT_OF_SERVICE' then
    if new.retired_at is null then
      new.retired_at := now();
    end if;
  else
    new.retired_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.vehicle_retired_stamp() from public, anon, authenticated;

create trigger vehicles_retired_stamp
before insert or update on public.vehicles
for each row execute function public.vehicle_retired_stamp();
