insert into public.fin_accounts (code, name_zh, name_en, kind, sort) values
  ('2220', '代收充电费', 'Charging fees collected for owners', 'LIABILITY', 2220),
  ('2230', '应付车主充电费', 'Owner charging reimbursements payable', 'LIABILITY', 2230),
  ('4066', '充电代收手续费收入', 'Charging collection fee revenue', 'REVENUE', 4066)
on conflict (code) do nothing;

insert into public.fin_mappings (kind, match, account, mode) values
  ('LINE', 'ADDITIONAL/charge.charging', '2220', 'ONCE')
on conflict (kind, match, version) do nothing;
