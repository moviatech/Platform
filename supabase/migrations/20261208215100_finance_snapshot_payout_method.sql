update public.fin_snapshot_sources set columns = columns || array['method'] where source_table = 'investor_withdrawals' and not ('method' = any (columns));
