create index investor_ledger_expense_idx on public.investor_ledger_entries ((metadata ->> 'expenseId')) where metadata ->> 'source' = 'expense';

create function public.investor_charge_expense(p_investor_id uuid, p_vehicle_id uuid, p_amount_cents integer, p_memo text, p_expense_id uuid, p_created_by uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allocation uuid;
  v_available bigint;
  v_deferred boolean;
  v_entry jsonb;
  v_ids jsonb;
begin
  if p_expense_id is null or coalesce(p_amount_cents, 0) <= 0 or coalesce(btrim(p_memo), '') = '' then
    raise exception 'invalid_charge';
  end if;
  perform pg_advisory_xact_lock(hashtext('investor_expense:' || p_expense_id::text));
  if exists (
    select 1 from public.investor_ledger_entries e
    where e.type = 'ADJUSTMENT' and e.metadata ->> 'source' = 'expense' and e.metadata ->> 'expenseId' = p_expense_id::text
      and not exists (select 1 from public.investor_ledger_entries r where r.reversal_of = e.id)
  ) then
    raise exception 'expense_already_charged';
  end if;
  select a.id into v_allocation
  from public.investor_allocations a
  join public.investors i on i.id = a.investor_id
  where a.investor_id = p_investor_id and a.vehicle_id = p_vehicle_id and i.status <> 'CLOSED'
  order by (a.status <> 'ENDED') desc, a.effective_from desc, a.created_at desc
  limit 1;
  if v_allocation is null then
    raise exception 'not_vehicle_owner';
  end if;
  perform pg_advisory_xact_lock(hashtext('investor:' || p_investor_id::text));
  select coalesce(sum(b.amount_cents), 0) into v_available from public.investor_ledger_entries b where b.investor_id = p_investor_id and b.bucket = 'AVAILABLE';
  v_deferred := v_available < p_amount_cents;
  v_entry := jsonb_build_object(
    'type', 'ADJUSTMENT',
    'bucket', case when v_deferred then 'PENDING' else 'AVAILABLE' end,
    'amount_cents', -p_amount_cents,
    'settles_at', case when v_deferred then now() end,
    'vehicle_id', p_vehicle_id,
    'allocation_id', v_allocation,
    'memo', btrim(p_memo),
    'created_by', p_created_by,
    'metadata', jsonb_strip_nulls(jsonb_build_object('source', 'expense', 'expenseId', p_expense_id, 'deferred', case when v_deferred then true end))
  );
  v_ids := public.investor_post(p_investor_id, jsonb_build_array(v_entry));
  return jsonb_build_object('entryId', v_ids -> 0, 'deferred', v_deferred);
end;
$$;

create function public.investor_reverse_expense(p_expense_id uuid, p_created_by uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_investor uuid;
  v_charge public.investor_ledger_entries%rowtype;
  v_ids jsonb;
begin
  if p_expense_id is null then
    raise exception 'invalid_charge';
  end if;
  perform pg_advisory_xact_lock(hashtext('investor_expense:' || p_expense_id::text));
  select e.investor_id into v_investor
  from public.investor_ledger_entries e
  where e.type = 'ADJUSTMENT' and e.metadata ->> 'source' = 'expense' and e.metadata ->> 'expenseId' = p_expense_id::text
    and not exists (select 1 from public.investor_ledger_entries r where r.reversal_of = e.id);
  if v_investor is null then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtext('investor:' || v_investor::text));
  select e.* into v_charge
  from public.investor_ledger_entries e
  where e.investor_id = v_investor and e.type = 'ADJUSTMENT' and e.metadata ->> 'source' = 'expense' and e.metadata ->> 'expenseId' = p_expense_id::text
    and not exists (select 1 from public.investor_ledger_entries r where r.reversal_of = e.id)
  for update of e;
  if not found then
    return null;
  end if;
  v_ids := public.investor_post(v_investor, jsonb_build_array(jsonb_build_object(
    'type', 'REVERSAL',
    'bucket', v_charge.bucket,
    'amount_cents', -v_charge.amount_cents,
    'settles_at', case when v_charge.bucket = 'PENDING' then v_charge.settles_at end,
    'vehicle_id', v_charge.vehicle_id,
    'allocation_id', v_charge.allocation_id,
    'reversal_of', v_charge.id,
    'memo', v_charge.memo,
    'created_by', p_created_by,
    'metadata', jsonb_build_object('source', 'expense', 'expenseId', p_expense_id)
  )));
  return jsonb_build_object('entryId', v_ids -> 0, 'investorId', v_investor, 'vehicleId', v_charge.vehicle_id, 'amountCents', -v_charge.amount_cents, 'memo', v_charge.memo);
end;
$$;

revoke all on function public.investor_charge_expense(uuid, uuid, integer, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.investor_charge_expense(uuid, uuid, integer, text, uuid, uuid) to service_role;
revoke all on function public.investor_reverse_expense(uuid, uuid) from public, anon, authenticated;
grant execute on function public.investor_reverse_expense(uuid, uuid) to service_role;
