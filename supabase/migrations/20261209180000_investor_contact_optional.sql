alter table public.investors drop constraint investors_contact_check;
alter table public.investors add constraint investors_contact_check check (kind = 'COMPANY' or silent or (email is not null and phone is not null));
