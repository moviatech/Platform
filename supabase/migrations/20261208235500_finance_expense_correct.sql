alter table public.fin_recurring drop constraint fin_recurring_every_months_check;
alter table public.fin_recurring add constraint fin_recurring_every_months_check check (every_months in (1, 3, 6, 12, 24));

create function public.fin_expense_save(p_row jsonb, p_by uuid, p_replace uuid, p_reason text, p_template jsonb) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.expenses%rowtype;
  v_old public.expenses%rowtype;
  v_recurring uuid;
  v_due date;
  v_template uuid;
  v_id uuid;
begin
  v_row := jsonb_populate_record(null::public.expenses, p_row);
  if p_replace is not null then
    select * into v_old from public.expenses e where e.id = p_replace for update;
    if not found or v_old.voided_at is not null then
      raise exception 'expense_not_open';
    end if;
    update public.expenses e set voided_at = now(), voided_by = p_by, void_reason = p_reason where e.id = p_replace;
    v_recurring := v_old.recurring_id;
    v_due := v_old.recurring_on;
    v_row.service_log_id := v_old.service_log_id;
  end if;
  if jsonb_typeof(p_template) = 'object' then
    if v_recurring is not null then
      raise exception 'expense_already_recurring';
    end if;
    insert into public.fin_recurring (name, category, amount_cents, every_months, starts_on, vendor, vehicle_id, location_id, method, paid_from, spread, created_by)
    select t.name, t.category, t.amount_cents, t.every_months, v_row.spent_on, t.vendor, t.vehicle_id, t.location_id, t.method, t.paid_from, coalesce(t.spread, false), p_by
    from jsonb_populate_record(null::public.fin_recurring, p_template) t
    returning id into v_template;
    v_recurring := v_template;
    v_due := v_row.spent_on;
  end if;
  insert into public.expenses (spent_on, category, amount_cents, vendor, vehicle_id, location_id, method, paid_from, service_from, service_to, capital, service_log_id, vendor_id, reference, note, recurring_id, recurring_on, created_by)
  values (v_row.spent_on, v_row.category, v_row.amount_cents, v_row.vendor, v_row.vehicle_id, v_row.location_id, v_row.method, v_row.paid_from, v_row.service_from, v_row.service_to, coalesce(v_row.capital, false), v_row.service_log_id, v_row.vendor_id, v_row.reference, v_row.note, v_recurring, v_due, p_by)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'recurring_id', v_template);
end;
$$;

revoke all on function public.fin_expense_save(jsonb, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.fin_expense_save(jsonb, uuid, uuid, text, jsonb) to service_role;
