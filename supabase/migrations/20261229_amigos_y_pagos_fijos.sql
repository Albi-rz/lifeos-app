-- Amigos y lo que te deben
create table public.friends (
  id bigint primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  color text not null default '#0E8F73',
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create unique index friends_user_name on public.friends (user_id, lower(name));

alter table public.transactions add constraint transactions_id_user_key unique (id, user_id);

create table public.debts (
  id bigint primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  friend_id bigint not null,
  transaction_id bigint,
  concept text not null default '',
  amount numeric not null check (amount > 0),
  paid_amount numeric not null default 0 check (paid_amount >= 0 and paid_amount <= amount),
  paid_at timestamptz,
  debt_date date not null default current_date,
  created_at timestamptz not null default now(),
  foreign key (friend_id, user_id) references public.friends (id, user_id) on delete cascade,
  foreign key (transaction_id, user_id) references public.transactions (id, user_id) on delete cascade
);
create index debts_user_date on public.debts (user_id, debt_date);
create index debts_friend on public.debts (friend_id, user_id);
create index debts_tx on public.debts (transaction_id, user_id);

alter table public.friends enable row level security;
alter table public.debts enable row level security;
create policy "Solo tus amigos" on public.friends for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Solo tus deudas" on public.debts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Pagos fijos con frecuencia
alter table public.recurring_transactions
  add column frequency text not null default 'monthly'
    check (frequency in ('weekly','monthly','bimonthly','quarterly','semiannual','annual')),
  add column start_date date,
  add column next_date date;
alter table public.transactions add column occurrence_date date;
create unique index transactions_recurring_once on public.transactions (recurring_id, occurrence_date)
  where recurring_id is not null and occurrence_date is not null;

-- los que ya existian siguen mensuales, desde su proxima fecha (no se inventan los meses pasados)
update public.recurring_transactions r set start_date = d.f, next_date = d.f
from (
  select id, case when x >= t then x else (x + interval '1 month')::date end f
  from (select id, (now() at time zone 'America/Lima')::date t,
          date_trunc('month', now() at time zone 'America/Lima')::date + least(greatest(coalesce(day_of_month,1),1),28) - 1 x
        from public.recurring_transactions) q
) d where d.id = r.id;

create function public.next_occurrence(p_start date, p_freq text, p_after date) returns date
language plpgsql immutable set search_path = '' as $$
declare
  step interval := case p_freq when 'weekly' then interval '7 days' when 'monthly' then interval '1 month'
    when 'bimonthly' then interval '2 months' when 'quarterly' then interval '3 months'
    when 'semiannual' then interval '6 months' else interval '1 year' end;
  n int := 0; d date := p_start;
begin
  -- siempre se cuenta desde la fecha inicial: un pago del 31 vuelve al 31 despues de febrero
  while d <= p_after and n < 5000 loop n := n + 1; d := (p_start + n * step)::date; end loop;
  return d;
end $$;

create function public.generate_recurring(p_today date, p_user uuid default auth.uid()) returns int
language plpgsql security invoker set search_path = '' as $$
declare r record; d date; made int := 0; k int; base bigint;
begin
  if p_user is null then return 0; end if;
  if p_today > (now() at time zone 'utc')::date + 1 then return 0; end if;
  for r in select * from public.recurring_transactions
           where user_id = p_user and coalesce(active, true) and next_date <= p_today for update loop
    d := r.next_date; k := 0;
    while d <= p_today and k < 120 loop
      k := k + 1;
      base := (extract(epoch from clock_timestamp()) * 1000000)::bigint + k;
      insert into public.transactions (id, user_id, name, category, amount, type, icon, iconbg, created_at, recurring_id, occurrence_date)
      values (base, p_user, r.name, r.category,
        case when r.type = 'income' then abs(r.amount) else -abs(r.amount) end, r.type,
        case when r.type = 'income' then '💰' else '💳' end,
        case when r.type = 'income' then 'rgba(34,197,94,0.15)' else 'rgba(239,68,68,0.15)' end,
        (d + time '12:00') at time zone 'America/Lima', r.id, d)
      on conflict (recurring_id, occurrence_date) where recurring_id is not null and occurrence_date is not null do nothing;
      if found then made := made + 1; end if;
      d := public.next_occurrence(coalesce(r.start_date, d), r.frequency, d);
    end loop;
    update public.recurring_transactions set next_date = d where id = r.id;
  end loop;
  return made;
end $$;
revoke execute on function public.generate_recurring(date, uuid) from public, anon;
grant execute on function public.generate_recurring(date, uuid) to authenticated, service_role;

-- Telegram: que chat es de quien
create table public.telegram_links (
  chat_id bigint primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  last_update_id bigint not null default 0,
  linked_at timestamptz not null default now()
);
create table public.telegram_codes (
  code text primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.telegram_links enable row level security;
alter table public.telegram_codes enable row level security; -- sin politicas: solo la usa el bot
create policy "Ver tu Telegram" on public.telegram_links for select to authenticated using ((select auth.uid()) = user_id);
create policy "Desconectar tu Telegram" on public.telegram_links for delete to authenticated using ((select auth.uid()) = user_id);
