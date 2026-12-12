alter table public.vehicles add column pickup_location_ids uuid[] not null default '{}';

alter table public.locations
  add column min_lead_hours integer check (min_lead_hours between 0 and 720),
  add column transfer_hours integer not null default 0 check (transfer_hours between 0 and 72);

create function public.location_gap(p_from uuid, p_to uuid) returns interval
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_from is null or p_to is null or p_from = p_to then interval '0'
    else make_interval(hours => coalesce((select max(l.transfer_hours) from public.locations l where l.id in (p_from, p_to)), 0))
  end
$$;

create function public.vehicle_free(p_vehicle_id uuid, p_from timestamptz, p_until timestamptz, p_ignore_reservation uuid default null, p_location_id uuid default null) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1
    from public.vehicle_allocations a
    left join public.reservations r on r.id = a.reservation_id
    where a.vehicle_id = p_vehicle_id
      and (p_ignore_reservation is null or a.reservation_id is distinct from p_ignore_reservation)
      and not (r.id is not null and r.status in ('REQUESTED', 'PENDING_PAYMENT') and r.expires_at is not null and r.expires_at < now())
      and a.period && tstzrange(p_from - public.location_gap(r.return_location_id, p_location_id), p_until + public.location_gap(p_location_id, r.pickup_location_id))
  )
$$;

revoke all on function public.location_gap(uuid, uuid) from public, anon, authenticated;
revoke all on function public.vehicle_free(uuid, timestamptz, timestamptz, uuid, uuid) from public, anon, authenticated;
grant execute on function public.location_gap(uuid, uuid) to service_role;
grant execute on function public.vehicle_free(uuid, timestamptz, timestamptz, uuid, uuid) to service_role;

create or replace function public.available_vehicles(p_class_id uuid, p_pickup_at timestamptz, p_return_at timestamptz, p_ignore_reservation uuid default null, p_location_id uuid default null)
returns setof public.vehicles
language sql
stable
security definer
set search_path = ''
as $$
  select v.*
  from public.vehicles v
  join public.vehicle_classes c on c.id = v.class_id
  where v.class_id = p_class_id
    and v.condition = 'IN_SERVICE'
    and (p_location_id is null or v.location_id = p_location_id or p_location_id = any (v.pickup_location_ids))
    and public.vehicle_free(v.id, p_pickup_at, p_return_at + make_interval(hours => c.buffer_hours), p_ignore_reservation, p_location_id)
    and not exists (
      select 1 from public.reservations o
      where o.assigned_vehicle_id = v.id and o.status = 'ACTIVE' and o.return_at < now()
        and (p_ignore_reservation is null or o.id <> p_ignore_reservation)
    )
  order by (p_location_id is not null and v.location_id = p_location_id) desc, (
    select max(upper(a.period)) from public.vehicle_allocations a
    where a.vehicle_id = v.id and upper(a.period) <= p_pickup_at
  ) desc nulls last, v.fleet_number;
$$;

create or replace function public.class_availability(p_location_id uuid, p_from timestamptz, p_window_start time, p_window_end time, p_step_minutes integer, p_days integer default 90)
returns table (class_id uuid, available integer, next_available_date date)
language sql
stable
security definer
set search_path = ''
as $$
  with loc as (
    select l.timezone from public.locations l where l.id = p_location_id
  ),
  cars as (
    select v.id, v.class_id, c.buffer_hours
    from public.vehicles v
    join public.vehicle_classes c on c.id = v.class_id
    where c.active
      and v.condition = 'IN_SERVICE'
      and (v.location_id = p_location_id or p_location_id = any (v.pickup_location_ids))
      and not exists (
        select 1 from public.reservations o
        where o.assigned_vehicle_id = v.id and o.status = 'ACTIVE' and o.return_at < now()
      )
  ),
  busy as (
    select a.vehicle_id, a.period, public.location_gap(r.return_location_id, p_location_id) as gap_before, public.location_gap(p_location_id, r.pickup_location_id) as gap_after
    from public.vehicle_allocations a
    left join public.reservations r on r.id = a.reservation_id
    where a.vehicle_id in (select k.id from cars k)
      and upper(a.period) + public.location_gap(r.return_location_id, p_location_id) > p_from
      and not (r.id is not null and r.status in ('REQUESTED', 'PENDING_PAYMENT') and r.expires_at is not null and r.expires_at < now())
  ),
  free_now as (
    select k.class_id, count(*)::integer as available
    from cars k
    where not exists (
      select 1 from busy b
      where b.vehicle_id = k.id
        and b.period && tstzrange(p_from - b.gap_before, p_from + interval '24 hours' + make_interval(hours => k.buffer_hours) + b.gap_after)
    )
    group by k.class_id
  ),
  slots as (
    select (d.day + p_window_start + make_interval(mins => n.step * p_step_minutes)) at time zone loc.timezone as starts_at, d.day::date as local_date
    from loc
    cross join generate_series((p_from at time zone loc.timezone)::date::timestamp, ((now() at time zone loc.timezone)::date + p_days)::timestamp, interval '1 day') as d(day)
    cross join generate_series(0, greatest(0, floor(extract(epoch from (p_window_end - p_window_start)) / 60 / greatest(p_step_minutes, 1))::integer)) as n(step)
  ),
  free_later as (
    select k.class_id, min(s.local_date) as next_available_date
    from cars k
    join slots s on s.starts_at >= p_from
    where not exists (select 1 from free_now f where f.class_id = k.class_id)
      and not exists (
        select 1 from busy b
        where b.vehicle_id = k.id
          and b.period && tstzrange(s.starts_at - b.gap_before, s.starts_at + interval '24 hours' + make_interval(hours => k.buffer_hours) + b.gap_after)
      )
    group by k.class_id
  )
  select c.id, coalesce(f.available, 0), case when coalesce(f.available, 0) = 0 then n.next_available_date end
  from public.vehicle_classes c
  left join free_now f on f.class_id = c.id
  left join free_later n on n.class_id = c.id
  where c.active
  order by c.sort_order;
$$;

create or replace function public.reschedule_reservation(p_reservation_id uuid, p_class_id uuid, p_pickup_at timestamptz, p_return_at timestamptz) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations;
  v_class public.vehicle_classes;
  v_blocked timestamptz;
  v_vehicle_id uuid;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_res.status = 'ACTIVE' then
    if p_class_id <> v_res.class_id or p_pickup_at <> v_res.pickup_at or p_return_at < v_res.return_at then
      raise exception 'reservation_closed';
    end if;
  elsif v_res.status not in ('REQUESTED', 'PENDING_PAYMENT', 'CONFIRMED') then
    raise exception 'reservation_closed';
  end if;
  if p_return_at <= p_pickup_at then
    raise exception 'invalid_period';
  end if;
  select * into v_class from public.vehicle_classes where id = p_class_id and active;
  if not found then
    raise exception 'class_not_found';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_class.id::text));
  v_blocked := p_return_at + make_interval(hours => v_class.buffer_hours);

  if v_res.assigned_vehicle_id is not null and v_res.class_id = p_class_id
    and public.vehicle_free(v_res.assigned_vehicle_id, p_pickup_at, v_blocked, p_reservation_id, v_res.pickup_location_id) then
    begin
      update public.vehicle_allocations
      set period = tstzrange(p_pickup_at, v_blocked)
      where reservation_id = p_reservation_id;
      v_vehicle_id := v_res.assigned_vehicle_id;
    exception when exclusion_violation then
      v_vehicle_id := null;
    end;
  end if;

  if v_vehicle_id is null and v_res.status = 'ACTIVE' then
    raise exception 'no_vehicle_available';
  end if;
  if v_vehicle_id is null then
    select id into v_vehicle_id from public.available_vehicles(p_class_id, p_pickup_at, p_return_at, p_reservation_id, v_res.pickup_location_id) limit 1;
    if v_vehicle_id is null then
      raise exception 'no_vehicle_available';
    end if;
    delete from public.vehicle_allocations where reservation_id = p_reservation_id;
    insert into public.vehicle_allocations (vehicle_id, period, reservation_id)
    values (v_vehicle_id, tstzrange(p_pickup_at, v_blocked), p_reservation_id);
  end if;

  update public.reservations
  set class_id = p_class_id,
      assigned_vehicle_id = v_vehicle_id,
      pickup_at = p_pickup_at,
      return_at = p_return_at,
      blocked_until = v_blocked
  where id = p_reservation_id;

  return v_vehicle_id;
end;
$$;

create or replace function public.staff_sees_vehicle(p_vehicle uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.staff_location_ids() is null
    or exists (
      select 1 from public.vehicles v
      where v.id = p_vehicle
        and (v.location_id = any (public.staff_location_ids()) or v.pickup_location_ids && public.staff_location_ids())
    )
$$;

drop policy vehicles_staff_read on public.vehicles;
create policy vehicles_staff_read on public.vehicles for select to authenticated using ((select public.is_staff()) and (public.staff_sees_location(location_id) or pickup_location_ids && public.staff_location_ids()));
