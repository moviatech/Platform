create or replace function public.investor_post(p_investor_id uuid, p_entries jsonb) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
  v_available bigint;
  v_change bigint := 0;
begin
  perform pg_advisory_xact_lock(hashtext('investor:' || p_investor_id::text));
  for v_entry in select * from jsonb_array_elements(p_entries) loop
    insert into public.investor_ledger_entries (
      investor_id, type, bucket, amount_cents, settles_at, reservation_id, vehicle_id, allocation_id, contribution_id, withdrawal_id, reversal_of, statement_id, memo, metadata, created_by
    ) values (
      p_investor_id,
      (v_entry ->> 'type')::public.investor_ledger_type,
      (v_entry ->> 'bucket')::public.investor_ledger_bucket,
      (v_entry ->> 'amount_cents')::integer,
      nullif(v_entry ->> 'settles_at', '')::timestamptz,
      nullif(v_entry ->> 'reservation_id', '')::uuid,
      nullif(v_entry ->> 'vehicle_id', '')::uuid,
      nullif(v_entry ->> 'allocation_id', '')::uuid,
      nullif(v_entry ->> 'contribution_id', '')::uuid,
      nullif(v_entry ->> 'withdrawal_id', '')::uuid,
      nullif(v_entry ->> 'reversal_of', '')::uuid,
      nullif(v_entry ->> 'statement_id', '')::uuid,
      nullif(v_entry ->> 'memo', ''),
      coalesce(v_entry -> 'metadata', '{}'::jsonb),
      nullif(v_entry ->> 'created_by', '')::uuid
    )
    returning id into v_id;
    v_ids := v_ids || to_jsonb(v_id);
    if (v_entry ->> 'bucket') = 'AVAILABLE' then
      v_change := v_change + (v_entry ->> 'amount_cents')::integer;
    end if;
  end loop;
  select coalesce(sum(amount_cents), 0) into v_available from public.investor_ledger_entries where investor_id = p_investor_id and bucket = 'AVAILABLE';
  if v_available < 0 and v_change < 0 then
    raise exception 'insufficient_available';
  end if;
  return v_ids;
end;
$$;

create function public.investor_refund_share(p_reservation_id uuid, p_payment_id uuid, p_delta_cents integer) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
  v_total integer;
  v_money text;
  v_share record;
  v_net integer;
  v_own integer;
  v_parked integer;
  v_cut integer;
  v_amount integer;
  v_held integer;
  v_available bigint;
  v_entry jsonb;
  v_meta jsonb;
  v_entries jsonb;
  v_posted integer := 0;
begin
  if p_delta_cents is null or p_delta_cents = 0 then
    return 0;
  end if;
  select number, total_cents into v_number, v_total from public.reservations where id = p_reservation_id;
  if coalesce(v_total, 0) <= 0 then
    return 0;
  end if;
  v_money := '$' || case when abs(p_delta_cents) % 100 = 0 then to_char(abs(p_delta_cents) / 100, 'FM999,999,999,990') else to_char(abs(p_delta_cents) / 100.0, 'FM999,999,999,990.00') end;
  for v_share in
    select e.id, e.investor_id, e.bucket, e.amount_cents, e.settles_at, e.vehicle_id, e.allocation_id
    from public.investor_ledger_entries e
    where e.reservation_id = p_reservation_id and e.type = 'RENTAL_SHARE' and e.reversal_of is null
      and not exists (select 1 from public.investor_ledger_entries r where r.reversal_of = e.id)
    order by e.investor_id, e.id
  loop
    perform pg_advisory_xact_lock(hashtext('investor:' || v_share.investor_id::text));
    select
      coalesce(-sum(a.amount_cents), 0),
      coalesce(-sum(a.amount_cents) filter (where coalesce(a.metadata ->> 'paymentId', p_payment_id::text) = p_payment_id::text), 0),
      coalesce(-sum(a.amount_cents) filter (where a.bucket = 'PENDING'), 0)
    into v_net, v_own, v_parked
    from public.investor_ledger_entries a
    where a.reservation_id = p_reservation_id and a.investor_id = v_share.investor_id and a.type = 'ADJUSTMENT'
      and a.allocation_id is not distinct from v_share.allocation_id and a.metadata ->> 'source' = 'refund'
      and not exists (select 1 from public.investor_ledger_entries r where r.reversal_of = a.id);
    v_cut := round(v_share.amount_cents::numeric * least(abs(p_delta_cents), v_total) / v_total)::integer;
    if p_delta_cents > 0 then
      v_amount := -least(v_cut, greatest(v_share.amount_cents - v_net, 0));
    else
      v_amount := least(v_cut, greatest(v_own, 0), greatest(v_net, 0));
    end if;
    if v_amount = 0 then
      continue;
    end if;
    v_meta := jsonb_strip_nulls(jsonb_build_object(
      'refundCents', p_delta_cents,
      'source', 'refund',
      'paymentId', p_payment_id,
      'restored', case when p_delta_cents < 0 then true end
    ));
    v_entry := jsonb_build_object(
      'type', 'ADJUSTMENT',
      'reservation_id', p_reservation_id,
      'vehicle_id', v_share.vehicle_id,
      'allocation_id', v_share.allocation_id,
      'memo', (case when p_delta_cents > 0 then 'Refund ' else 'Refund failed ' end) || coalesce(v_number, '') || ' ' || v_money
    );
    if v_share.bucket = 'PENDING' then
      v_entries := jsonb_build_array(v_entry || jsonb_build_object('bucket', 'PENDING', 'amount_cents', v_amount, 'settles_at', v_share.settles_at, 'metadata', v_meta));
    else
      if v_amount < 0 then
        select coalesce(sum(b.amount_cents), 0) into v_available from public.investor_ledger_entries b where b.investor_id = v_share.investor_id and b.bucket = 'AVAILABLE';
        v_held := case when v_available + v_amount < 0 then v_amount else 0 end;
      else
        v_held := least(v_amount, greatest(v_parked, 0));
      end if;
      v_entries := '[]'::jsonb;
      if v_held <> 0 then
        v_entries := v_entries || jsonb_build_array(v_entry || jsonb_build_object('bucket', 'PENDING', 'amount_cents', v_held, 'settles_at', now(), 'metadata', v_meta || jsonb_build_object('deferred', true)));
      end if;
      if v_amount <> v_held then
        v_entries := v_entries || jsonb_build_array(v_entry || jsonb_build_object('bucket', 'AVAILABLE', 'amount_cents', v_amount - v_held, 'metadata', v_meta));
      end if;
    end if;
    perform public.investor_post(v_share.investor_id, v_entries);
    insert into public.audit_events (actor_type, action, entity_type, entity_id, metadata)
    values (
      'SYSTEM',
      case when p_delta_cents > 0 then 'investor.share_refund_adjusted' else 'investor.share_refund_restored' end,
      'reservation',
      p_reservation_id::text,
      jsonb_build_object('investorId', v_share.investor_id, 'amountCents', v_amount, 'refundCents', p_delta_cents, 'paymentId', p_payment_id, 'number', v_number)
    );
    v_posted := v_posted + 1;
  end loop;
  return v_posted;
exception
  when deadlock_detected or serialization_failure or lock_not_available then
    raise;
  when others then
    insert into public.audit_events (actor_type, action, entity_type, entity_id, metadata)
    values ('SYSTEM', 'investor.share_refund_failed', 'reservation', p_reservation_id::text, jsonb_build_object('paymentId', p_payment_id, 'refundCents', p_delta_cents, 'reason', sqlerrm));
    return -1;
end;
$$;

create function public.payment_set_refunded(p_payment_id uuid, p_from integer, p_to integer) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation uuid;
  v_kind public.payment_kind;
begin
  if p_from is null or p_to is null or p_to < 0 or p_to = p_from then
    return false;
  end if;
  update public.payments
  set amount_refunded_cents = p_to,
      status = (case when p_to <= 0 then 'SUCCEEDED' when p_to >= amount_captured_cents then 'REFUNDED' else 'PARTIALLY_REFUNDED' end)::public.payment_status
  where id = p_payment_id and amount_refunded_cents = p_from
  returning reservation_id, kind into v_reservation, v_kind;
  if not found then
    return false;
  end if;
  if v_kind = 'RENTAL' then
    perform public.investor_refund_share(v_reservation, p_payment_id, p_to - p_from);
  end if;
  return true;
end;
$$;

create function public.refund_offline_payment(p_payment_id uuid, p_amount_cents integer, p_method text, p_reason text, p_created_by uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund uuid;
  v_reservation uuid;
  v_kind public.payment_kind;
begin
  v_refund := public.record_offline_refund(p_payment_id, p_amount_cents, p_method, p_reason, p_created_by);
  select reservation_id, kind into v_reservation, v_kind from public.payments where id = p_payment_id;
  if v_kind = 'RENTAL' then
    perform public.investor_refund_share(v_reservation, p_payment_id, p_amount_cents);
  end if;
  return v_refund;
end;
$$;

revoke all on function public.investor_refund_share(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.investor_refund_share(uuid, uuid, integer) to service_role;
revoke all on function public.payment_set_refunded(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.payment_set_refunded(uuid, integer, integer) to service_role;
revoke all on function public.refund_offline_payment(uuid, integer, text, text, uuid) from public, anon, authenticated;
grant execute on function public.refund_offline_payment(uuid, integer, text, text, uuid) to service_role;
