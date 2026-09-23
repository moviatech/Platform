alter table public.investors add column silent boolean not null default false;

alter table public.investor_withdrawals alter column bank_account_id drop not null;
alter table public.investor_withdrawals add column method text check (method in ('ZELLE', 'CHECK', 'WIRE', 'ACH', 'CASH', 'OTHER'));
alter table public.investor_withdrawals add constraint investor_withdrawals_target_check check (bank_account_id is not null or method is not null);

create function public.investor_record_payout(p_investor uuid, p_amount integer, p_method text, p_reference text, p_paid_at timestamptz, p_actor uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_meta jsonb := jsonb_build_object('source', 'manual', 'method', p_method);
  v_label text := case when p_method = 'ACH' then 'ACH' else initcap(p_method) end;
  v_at timestamptz := coalesce(p_paid_at, now());
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount';
  end if;
  if not exists (select 1 from public.investors where id = p_investor and company_id is null and status in ('ACTIVE', 'SUSPENDED')) then
    raise exception 'investor_unavailable';
  end if;
  if exists (select 1 from public.investors where company_id = p_investor) then
    raise exception 'investor_has_members';
  end if;
  insert into public.investor_withdrawals (investor_id, bank_account_id, amount_cents, status, method, reviewed_by, reviewed_at, paid_by, paid_reference, paid_at, created_at)
  values (p_investor, null, p_amount, 'PAID', p_method, p_actor, now(), p_actor, nullif(p_reference, ''), v_at, v_at)
  returning id into v_id;
  perform public.investor_post(p_investor, jsonb_build_array(
    jsonb_build_object('type', 'WITHHELD', 'bucket', 'AVAILABLE', 'amount_cents', -p_amount, 'withdrawal_id', v_id, 'memo', v_label, 'metadata', v_meta, 'created_by', p_actor),
    jsonb_build_object('type', 'WITHDRAWAL', 'bucket', 'PAID_OUT', 'amount_cents', p_amount, 'withdrawal_id', v_id, 'memo', coalesce(nullif(p_reference, ''), v_label), 'metadata', v_meta, 'created_by', p_actor)
  ));
  return v_id;
end;
$$;

revoke all on function public.investor_record_payout(uuid, integer, text, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.investor_record_payout(uuid, integer, text, text, timestamptz, uuid) to service_role;

create function public.investor_record_capital(p_investor uuid, p_amount integer, p_reference text, p_received_at timestamptz, p_actor uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount';
  end if;
  if not exists (select 1 from public.investors where id = p_investor and company_id is null and status in ('ACTIVE', 'SUSPENDED')) then
    raise exception 'investor_unavailable';
  end if;
  insert into public.investor_contributions (investor_id, kind, status, amount_cents, received_cents, bank_reference, decided_by, decided_at, created_at)
  values (p_investor, 'CAPITAL', 'CONFIRMED', p_amount, p_amount, nullif(p_reference, ''), p_actor, coalesce(p_received_at, now()), coalesce(p_received_at, now()))
  returning id into v_id;
  perform public.investor_post(p_investor, jsonb_build_array(
    jsonb_build_object('type', 'CAPITAL_IN', 'bucket', 'AVAILABLE', 'amount_cents', p_amount, 'contribution_id', v_id, 'memo', nullif(p_reference, ''), 'metadata', jsonb_build_object('source', 'manual'), 'created_by', p_actor)
  ));
  return v_id;
end;
$$;

revoke all on function public.investor_record_capital(uuid, integer, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.investor_record_capital(uuid, integer, text, timestamptz, uuid) to service_role;
