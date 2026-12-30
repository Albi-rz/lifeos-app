-- Una deuda en dolares sigue en dolares hasta que se paga. 'amount' es su valor en soles al ultimo cambio,
-- asi todo lo demas (bot, cierre, limites) funciona igual; lo ya pagado queda fijo.
alter table public.debts add column usd numeric check (usd > 0), add column usd_paid numeric not null default 0 check (usd_paid >= 0);
alter table public.fx_rates add column updated_at timestamptz not null default now();

create function public.save_usd_rate(p_day date, p_rate numeric) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  insert into public.fx_rates (day, usd_pen, updated_at) values (p_day, p_rate, now())
    on conflict (day) do update set usd_pen = excluded.usd_pen, updated_at = now();
  if exists (select 1 from public.fx_rates where day > p_day) then return 0; end if;
  update public.debts set amount = greatest(0.01, paid_amount + round((usd - usd_paid) * p_rate, 2))
    where usd is not null and usd_paid < usd;
  get diagnostics n = row_count;
  update public.transactions t set amount = -d.amount from public.debts d
    where d.transaction_id = t.id and d.direction = 'owe' and d.usd is not null and d.usd_paid < d.usd and t.amount <> -d.amount;
  return n;
end $$;
revoke execute on function public.save_usd_rate(date, numeric) from public, anon, authenticated;
grant execute on function public.save_usd_rate(date, numeric) to service_role;

-- el cambio se refresca cada 30 minutos
select cron.schedule('lifeos-cambio', '10,40 * * * *', $$
  select net.http_post(
    url := 'https://nbnnpxqytyfkikxybljk.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'lifeos_cron')),
    body := '{"action":"rate"}'::jsonb, timeout_milliseconds := 30000)
$$);
