-- Dolares: el monto siempre se guarda en soles; 'usd' recuerda cuanto fue en dolares
create table public.fx_rates (
  day date primary key,
  usd_pen numeric not null check (usd_pen between 2 and 8)
);
alter table public.fx_rates enable row level security;
revoke all on public.fx_rates from anon, authenticated;
grant select on public.fx_rates to authenticated;
create policy "Ver el tipo de cambio" on public.fx_rates for select to authenticated using (true);
alter table public.transactions add column usd numeric check (usd > 0);
alter table public.recurring_transactions add column currency text not null default 'PEN' check (currency in ('PEN', 'USD'));

-- el cambio de ese dia, o el mas cercano que tengamos
create function public.usd_rate(p_day date) returns numeric
language sql stable security invoker set search_path = '' as $$
  select coalesce((select usd_pen from public.fx_rates where day <= p_day order by day desc limit 1),
                  (select usd_pen from public.fx_rates order by day limit 1))
$$;
revoke execute on function public.usd_rate(date) from public, anon;
grant execute on function public.usd_rate(date) to authenticated, service_role;

create or replace function public.generate_recurring(p_today date, p_user uuid default auth.uid()) returns int
language plpgsql security invoker set search_path = '' as $$
declare r record; d date; made int := 0; k int; base bigint; soles numeric; rate numeric;
begin
  if p_user is null then return 0; end if;
  if p_today > (now() at time zone 'utc')::date + 1 then return 0; end if;
  for r in select * from public.recurring_transactions
           where user_id = p_user and coalesce(active, true) and next_date <= p_today for update loop
    d := r.next_date; k := 0;
    while d <= p_today and k < 120 loop
      k := k + 1; soles := abs(r.amount);
      if r.currency = 'USD' then
        rate := public.usd_rate(d);
        exit when rate is null; -- sin tipo de cambio espera, no inventa un monto
        soles := round(soles * rate, 2);
      end if;
      base := (extract(epoch from clock_timestamp()) * 1000000)::bigint + k;
      insert into public.transactions (id, user_id, name, category, amount, type, icon, iconbg, created_at, recurring_id, occurrence_date, usd)
      values (base, p_user, r.name, r.category,
        case when r.type = 'income' then soles else -soles end, r.type,
        case when r.type = 'income' then '💰' else '💳' end,
        case when r.type = 'income' then 'rgba(34,197,94,0.15)' else 'rgba(239,68,68,0.15)' end,
        (d + time '12:00') at time zone 'America/Lima', r.id, d, case when r.currency = 'USD' then abs(r.amount) end)
      on conflict (recurring_id, occurrence_date) where recurring_id is not null and occurrence_date is not null do nothing;
      if found then made := made + 1; end if;
      d := public.next_occurrence(coalesce(r.start_date, d), r.frequency, d);
    end loop;
    update public.recurring_transactions set next_date = d where id = r.id;
  end loop;
  return made;
end $$;

-- Avisos de limite: uno por categoria, mes y nivel (80 o 100)
alter table public.telegram_links add column remind_budget boolean not null default true;
grant update (remind_budget) on public.telegram_links to authenticated;
create table public.budget_alerts (
  user_id uuid not null references auth.users(id) on delete cascade,
  month date not null,
  category text not null,
  level int not null check (level in (80, 100)),
  primary key (user_id, month, category, level)
);
alter table public.budget_alerts enable row level security;
revoke all on public.budget_alerts from anon, authenticated;

create function public.claim_budget_alerts(p_user uuid, p_day date) returns table (category text, spent numeric, budget numeric, level int)
language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', p_day)::date; b record;
begin
  for b in
    with own as (
      select t.category c, sum(abs(t.amount) - coalesce((select sum(d.amount) from public.debts d where d.transaction_id = t.id and d.direction = 'lent'), 0)) n
      from public.transactions t
      where t.user_id = p_user and t.type = 'expense'
        and t.created_at >= (m::timestamp at time zone 'America/Lima') and t.created_at < ((m + interval '1 month')::timestamp at time zone 'America/Lima')
      group by 1
      union all
      select e.category, sum(case when e.payer = p_user then e.amount - e.other_share else e.other_share end)
      from public.shared_expenses e join public.couple_members me on me.couple_id = e.couple_id and me.user_id = p_user and me.left_at is null
      where e.kind = 'expense' and e.day >= m and e.day < (m + interval '1 month')::date
      group by 1)
    select g.category cat, g.budget_limit lim, sum(own.n) tot from public.budgets g join own on own.c = g.category
    where g.user_id = p_user and g.budget_limit > 0 group by 1, 2 having sum(own.n) >= g.budget_limit * 0.8
  loop
    level := case when b.tot >= b.lim then 100 else 80 end;
    insert into public.budget_alerts values (p_user, m, b.cat, level) on conflict do nothing;
    if found then
      if level = 100 then insert into public.budget_alerts values (p_user, m, b.cat, 80) on conflict do nothing; end if;
      category := b.cat; spent := b.tot; budget := b.lim;
      return next;
    end if;
  end loop;
end $$;
revoke execute on function public.claim_budget_alerts(uuid, date) from public, anon, authenticated;
grant execute on function public.claim_budget_alerts(uuid, date) to service_role;
