create function public.complete_past_reservation(p_reservation_id uuid, p_start_odometer integer, p_end_odometer integer) returns void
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
  if v_res.status <> 'CONFIRMED' or v_res.assigned_vehicle_id is null then
    raise exception 'invalid_transition';
  end if;
  if v_res.return_at > now() then
    raise exception 'not_past';
  end if;
  update public.reservations
  set status = 'COMPLETED',
      expires_at = null,
      actual_pickup_at = pickup_at,
      actual_return_at = return_at,
      completed_at = return_at,
      start_odometer = p_start_odometer,
      end_odometer = p_end_odometer
  where id = p_reservation_id;
end;
$$;

revoke all on function public.complete_past_reservation(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.complete_past_reservation(uuid, integer, integer) to service_role;
