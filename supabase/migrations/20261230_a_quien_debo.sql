-- 'lent' = te deben; 'owe' = lo debes tu (pago otra persona o te prestaron)
alter table public.debts add column direction text not null default 'lent' check (direction in ('lent', 'owe'));
