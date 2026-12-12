alter table public.damage_claims
  drop constraint damage_claims_status_check,
  drop constraint damage_claims_amount_cents_check,
  drop constraint damage_claims_consent_method_check;

alter table public.damage_claims
  add constraint damage_claims_status_check check (status in ('PENDING_AMOUNT', 'PENDING_CONSENT', 'CONSENTED', 'DISPUTED', 'CHARGED', 'INSURANCE', 'CLOSED')),
  add constraint damage_claims_amount_cents_check check (amount_cents > 0 or (amount_cents = 0 and status in ('PENDING_AMOUNT', 'INSURANCE', 'CLOSED'))),
  add constraint damage_claims_consent_method_check check (consent_method in ('PORTAL', 'ONSITE', 'LINK')),
  add column ack_at timestamptz,
  add column ack_name text,
  add column ack_signature text,
  add column ack_text text,
  add column ack_ip text,
  add column ack_user_agent text,
  add column link_sent_at timestamptz;
