alter table public.payments add column stripe_fee_cents integer check (stripe_fee_cents >= 0);

create unique index investor_ledger_fee_true_up_idx on public.investor_ledger_entries (reservation_id, allocation_id, (metadata ->> 'round')) where type = 'ADJUSTMENT' and reversal_of is null and metadata ->> 'source' = 'fee_true_up';
