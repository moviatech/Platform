alter table public.vehicles add column insurance_cover text not null default 'COMPANY' check (insurance_cover in ('COMPANY', 'PERSONAL'));

create function public.cover_allows(p_cover text, p_protection text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_cover = 'COMPANY' or coalesce(p_protection, 'none') not in ('standard', 'premier')
$$;

revoke all on function public.cover_allows(text, text) from public, anon, authenticated;
grant execute on function public.cover_allows(text, text) to service_role;

alter table public.locations add column shared_min_days integer not null default 7 check (shared_min_days between 0 and 365);

create function public.shared_length_ok(p_location_id uuid, p_pickup_at timestamptz, p_return_at timestamptz) returns boolean
language sql
stable
set search_path = ''
as $$
  select ceil(extract(epoch from (p_return_at - p_pickup_at)) / 86400.0) >= coalesce((select l.shared_min_days from public.locations l where l.id = p_location_id), 0)
$$;

revoke all on function public.shared_length_ok(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.shared_length_ok(uuid, timestamptz, timestamptz) to service_role;

drop function public.available_vehicles(uuid, timestamptz, timestamptz, uuid, uuid);

create function public.available_vehicles(p_class_id uuid, p_pickup_at timestamptz, p_return_at timestamptz, p_ignore_reservation uuid default null, p_location_id uuid default null, p_protection text default null, p_any_length boolean default false)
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
    and public.cover_allows(v.insurance_cover, p_protection)
    and (p_location_id is null or v.location_id = p_location_id or (p_location_id = any (v.pickup_location_ids) and (p_any_length or public.shared_length_ok(p_location_id, p_pickup_at, p_return_at))))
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

revoke all on function public.available_vehicles(uuid, timestamptz, timestamptz, uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.available_vehicles(uuid, timestamptz, timestamptz, uuid, uuid, text, boolean) to service_role;

create or replace function public.create_reservation(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_class public.vehicle_classes;
  v_vehicle_id uuid;
  v_customer_id uuid;
  v_reservation_id uuid;
  v_number text;
  v_pickup timestamptz := (payload ->> 'pickup_at')::timestamptz;
  v_return timestamptz := (payload ->> 'return_at')::timestamptz;
  v_blocked timestamptz;
  v_customer jsonb := payload -> 'customer';
  v_email text := nullif(lower(trim(v_customer ->> 'email')), '');
  v_phone text := right(regexp_replace(coalesce(v_customer ->> 'phone', ''), '\D', '', 'g'), 10);
  v_coupon_id uuid := nullif(payload ->> 'coupon_id', '')::uuid;
  v_item jsonb;
  v_index integer := 0;
  v_protection text := coalesce(payload ->> 'protection', 'none');
  v_any_length boolean := coalesce((payload ->> 'any_length')::boolean, false);
begin
  select * into v_class from public.vehicle_classes where id = (payload ->> 'class_id')::uuid and active;
  if not found then
    raise exception 'class_not_found';
  end if;
  if v_return <= v_pickup then
    raise exception 'invalid_period';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_class.id::text));
  perform public.expire_stale_reservations();

  v_blocked := v_return + make_interval(hours => v_class.buffer_hours);

  if payload ? 'vehicle_id' and payload ->> 'vehicle_id' is not null then
    select id into v_vehicle_id from public.available_vehicles(v_class.id, v_pickup, v_return, null, (payload ->> 'location_id')::uuid, v_protection, v_any_length)
    where id = (payload ->> 'vehicle_id')::uuid;
    if v_vehicle_id is null and exists (
      select 1 from public.vehicles where id = (payload ->> 'vehicle_id')::uuid and not public.cover_allows(insurance_cover, v_protection)
    ) then
      raise exception 'vehicle_cover_conflict';
    end if;
  else
    select id into v_vehicle_id from public.available_vehicles(v_class.id, v_pickup, v_return, null, (payload ->> 'location_id')::uuid, v_protection, v_any_length) limit 1;
  end if;
  if v_vehicle_id is null then
    raise exception 'no_vehicle_available';
  end if;

  if payload ? 'customer_id' and payload ->> 'customer_id' is not null then
    v_customer_id := (payload ->> 'customer_id')::uuid;
  end if;
  if v_customer_id is null and v_email is not null then
    select id into v_customer_id from public.customers where lower(email) = v_email;
  end if;

  if exists (
    select 1 from public.customers
    where dnr_flag and (id = v_customer_id or (length(v_phone) >= 7 and right(phone_normalized, 10) = v_phone))
  ) then
    raise exception 'customer_blocked';
  end if;

  if v_customer_id is null then
    insert into public.customers (full_name, email, phone, wechat, preferred_language)
    values (
      coalesce(nullif(trim(v_customer ->> 'full_name'), ''), 'Guest'),
      v_email,
      nullif(trim(v_customer ->> 'phone'), ''),
      nullif(trim(v_customer ->> 'wechat'), ''),
      coalesce(nullif(v_customer ->> 'preferred_language', ''), 'en')
    )
    returning id into v_customer_id;
  else
    update public.customers set
      email = coalesce(email, v_email),
      phone = coalesce(phone, nullif(trim(v_customer ->> 'phone'), '')),
      wechat = coalesce(wechat, nullif(trim(v_customer ->> 'wechat'), ''))
    where id = v_customer_id;
  end if;

  if v_coupon_id is not null then
    perform public.claim_coupon(v_coupon_id, v_customer_id, null);
  end if;

  v_number := public.generate_reservation_number();

  insert into public.reservations (
    number, customer_id, class_id, assigned_vehicle_id, pickup_location_id, return_location_id,
    pickup_at, return_at, blocked_until, status, rate_plan, pickup_method, delivery_address,
    protection, add_ons, driver_age_band, pricing_config_id, quote_snapshot, policy_snapshot,
    rental_days, subtotal_cents, discount_cents, tax_cents, tax_rate_bps, taxable_cents, total_cents, security_hold_cents,
    booking_source, lead_id, expires_at, customer_notes, internal_notes, created_by, coupon_id
  ) values (
    v_number, v_customer_id, v_class.id, v_vehicle_id,
    (payload ->> 'location_id')::uuid, (payload ->> 'location_id')::uuid,
    v_pickup, v_return, v_blocked,
    (payload ->> 'status')::public.reservation_status,
    (payload ->> 'rate_plan')::public.rate_plan,
    coalesce((payload ->> 'pickup_method')::public.pickup_method, 'STORE'),
    nullif(payload ->> 'delivery_address', ''),
    v_protection,
    coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(payload -> 'add_ons', '[]'::jsonb))), '{}'),
    coalesce(payload ->> 'driver_age_band', '25_PLUS'),
    (payload ->> 'pricing_config_id')::uuid,
    payload -> 'quote',
    coalesce(payload -> 'policy', '{}'::jsonb),
    (payload -> 'quote' ->> 'days')::integer,
    (payload -> 'quote' ->> 'subtotalCents')::integer,
    (payload -> 'quote' ->> 'discountCents')::integer,
    (payload -> 'quote' ->> 'taxCents')::integer,
    coalesce((payload -> 'quote' ->> 'taxRateBps')::numeric, 0),
    coalesce((payload -> 'quote' ->> 'taxableCents')::integer, 0),
    (payload -> 'quote' ->> 'totalCents')::integer,
    (payload -> 'quote' ->> 'securityHoldCents')::integer,
    (payload ->> 'booking_source')::public.booking_source,
    nullif(payload ->> 'lead_id', '')::uuid,
    nullif(payload ->> 'expires_at', '')::timestamptz,
    nullif(payload ->> 'customer_notes', ''),
    nullif(payload ->> 'internal_notes', ''),
    nullif(payload ->> 'created_by', '')::uuid,
    v_coupon_id
  )
  returning id into v_reservation_id;

  insert into public.vehicle_allocations (vehicle_id, period, reservation_id)
  values (v_vehicle_id, tstzrange(v_pickup, v_blocked), v_reservation_id);

  for v_item in select * from jsonb_array_elements(coalesce(payload -> 'quote' -> 'lines', '[]'::jsonb)) loop
    insert into public.reservation_line_items (reservation_id, type, code, description, quantity, unit_cents, amount_cents, taxable, sort_order)
    values (
      v_reservation_id,
      (v_item ->> 'type')::public.line_item_type,
      v_item ->> 'code',
      v_item ->> 'description',
      coalesce((v_item ->> 'quantity')::numeric, 1),
      coalesce((v_item ->> 'unitCents')::integer, 0),
      (v_item ->> 'amountCents')::integer,
      coalesce((v_item ->> 'taxable')::boolean, true),
      v_index
    );
    v_index := v_index + 1;
  end loop;

  return jsonb_build_object('id', v_reservation_id, 'number', v_number, 'vehicle_id', v_vehicle_id, 'customer_id', v_customer_id);
end;
$function$;

create or replace function public.assign_reservation_vehicle(p_reservation_id uuid, p_vehicle_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then
    raise exception 'reservation_not_found';
  end if;
  if v_res.status not in ('REQUESTED', 'PENDING_PAYMENT', 'CONFIRMED') then
    raise exception 'reservation_not_assignable';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_res.class_id::text));
  if exists (select 1 from public.vehicles where id = p_vehicle_id and not public.cover_allows(insurance_cover, v_res.protection)) then
    raise exception 'vehicle_cover_conflict';
  end if;
  if not exists (
    select 1 from public.available_vehicles(
      (select class_id from public.vehicles where id = p_vehicle_id), v_res.pickup_at, v_res.return_at, p_reservation_id
    ) where id = p_vehicle_id
  ) then
    raise exception 'vehicle_not_available';
  end if;
  update public.vehicle_allocations set vehicle_id = p_vehicle_id where reservation_id = p_reservation_id;
  update public.reservations set assigned_vehicle_id = p_vehicle_id where id = p_reservation_id;
end;
$$;

drop function public.reschedule_reservation(uuid, uuid, timestamptz, timestamptz);

create function public.reschedule_reservation(p_reservation_id uuid, p_class_id uuid, p_pickup_at timestamptz, p_return_at timestamptz, p_protection text default null) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations;
  v_class public.vehicle_classes;
  v_blocked timestamptz;
  v_vehicle_id uuid;
  v_protection text;
  v_cover_ok boolean;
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
  v_protection := coalesce(p_protection, v_res.protection);
  v_cover_ok := coalesce((select public.cover_allows(v.insurance_cover, v_protection) from public.vehicles v where v.id = v_res.assigned_vehicle_id), true);

  if v_res.assigned_vehicle_id is not null and v_res.class_id = p_class_id and v_cover_ok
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
    raise exception '%', case when v_cover_ok then 'no_vehicle_available' else 'vehicle_cover_conflict' end;
  end if;
  if v_vehicle_id is null then
    select id into v_vehicle_id from public.available_vehicles(p_class_id, p_pickup_at, p_return_at, p_reservation_id, v_res.pickup_location_id, v_protection) limit 1;
    if v_vehicle_id is null then
      raise exception '%', case when v_cover_ok then 'no_vehicle_available' else 'vehicle_cover_conflict' end;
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

revoke all on function public.reschedule_reservation(uuid, uuid, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.reschedule_reservation(uuid, uuid, timestamptz, timestamptz, text) to service_role;
