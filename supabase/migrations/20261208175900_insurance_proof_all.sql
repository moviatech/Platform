update public.reservations
set insurance_state = case when insurance_proof_path is null then 'PENDING' else 'UPLOADED' end
where status in ('REQUESTED', 'PENDING_PAYMENT', 'CONFIRMED')
  and protection in ('none', 'basic')
  and insurance_state = 'NOT_REQUIRED';
