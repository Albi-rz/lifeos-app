alter table public.telegram_links
  add column remind_bills boolean not null default true,
  add column remind_close boolean not null default true,
  add column bills_sent date,
  add column close_sent date;
revoke insert, update on public.telegram_links from anon, authenticated;
grant update (remind_bills, remind_close) on public.telegram_links to authenticated;
create policy "Elegir tus avisos" on public.telegram_links for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- clave al azar que solo conocen la base y la funcion de avisos
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'lifeos_cron');
create function public.check_cron_key(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'lifeos_cron' and decrypted_secret = p_key)
$$;
revoke execute on function public.check_cron_key(text) from public, anon, authenticated;
grant execute on function public.check_cron_key(text) to service_role;

-- 9:00 a. m. de Lima, con un segundo intento a las 9:30 (no repite lo ya enviado)
select cron.schedule('lifeos-avisos', '0,30 14 * * *', $$
  select net.http_post(
    url := 'https://nbnnpxqytyfkikxybljk.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'lifeos_cron')),
    body := '{"action":"daily"}'::jsonb, timeout_milliseconds := 30000)
$$);
