create table public.couples (
  id uuid primary key default gen_random_uuid(),
  invite text unique,
  invite_until timestamptz,
  created_at timestamptz not null default now()
);
create table public.couple_members (
  couple_id uuid not null references public.couples(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  left_at timestamptz,
  primary key (couple_id, user_id)
);
create unique index couple_one_active on public.couple_members (user_id) where left_at is null;

create table public.shared_expenses (
  id bigint primary key,
  couple_id uuid not null,
  payer uuid not null,
  kind text not null default 'expense' check (kind in ('expense', 'payment')),
  concept text not null check (length(trim(concept)) between 1 and 120),
  category text not null default 'Otra',
  amount numeric not null check (amount > 0),
  other_share numeric not null check (other_share >= 0 and other_share <= amount), -- lo que le toca a quien NO pago
  day date not null,
  created_at timestamptz not null default now(),
  foreign key (couple_id, payer) references public.couple_members (couple_id, user_id) on delete cascade
);
create index shared_couple_day on public.shared_expenses (couple_id, day);
create index shared_payer on public.shared_expenses (couple_id, payer);

-- mi pareja activa; p_open = solo si estan los dos y nadie se fue
create function public.my_couple(p_open boolean default false) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.couple_id from public.couple_members m
  where m.user_id = (select auth.uid()) and m.left_at is null
    and (not p_open or (select count(*) = 2 and bool_and(x.left_at is null) from public.couple_members x where x.couple_id = m.couple_id))
$$;
revoke execute on function public.my_couple(boolean) from public, anon;
grant execute on function public.my_couple(boolean) to authenticated, service_role;

alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.shared_expenses enable row level security;
revoke all on public.couples from anon, authenticated;
revoke all on public.couple_members, public.shared_expenses from anon, authenticated;
grant select on public.couple_members to authenticated;
grant select, insert, update, delete on public.shared_expenses to authenticated;
create policy "Ver a tu pareja" on public.couple_members for select to authenticated using (couple_id = (select public.my_couple()));
create policy "Ver gastos en pareja" on public.shared_expenses for select to authenticated using (couple_id = (select public.my_couple()));
create policy "Agregar gastos en pareja" on public.shared_expenses for insert to authenticated with check (couple_id = (select public.my_couple(true)));
create policy "Editar gastos en pareja" on public.shared_expenses for update to authenticated using (couple_id = (select public.my_couple(true))) with check (couple_id = (select public.my_couple(true)));
create policy "Borrar gastos en pareja" on public.shared_expenses for delete to authenticated using (couple_id = (select public.my_couple(true)));

create function public.couple_invite(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c uuid; code text := replace(gen_random_uuid()::text, '-', '');
begin
  if uid is null then raise exception 'Vuelve a entrar a LifeOS.'; end if;
  select couple_id into c from public.couple_members where user_id = uid and left_at is null;
  if c is null then
    insert into public.couples default values returning id into c;
    insert into public.couple_members (couple_id, user_id, name) values (c, uid, trim(p_name));
  elsif (select count(*) from public.couple_members where couple_id = c) > 1 then
    raise exception 'Ya compartes gastos con alguien.';
  else update public.couple_members set name = trim(p_name) where couple_id = c and user_id = uid;
  end if;
  update public.couples set invite = code, invite_until = now() + interval '48 hours' where id = c;
  return code;
end $$;

create function public.couple_join(p_code text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c uuid; mine uuid; who text;
begin
  if uid is null then raise exception 'Vuelve a entrar a LifeOS.'; end if;
  select id into c from public.couples where invite = p_code and invite_until > now() for update;
  if c is null then raise exception 'Esa invitación ya se usó o venció. Pide otra.'; end if;
  if exists (select 1 from public.couple_members where couple_id = c and user_id = uid) then raise exception 'Es tu propia invitación. Envíasela a tu pareja.'; end if;
  if (select count(*) from public.couple_members where couple_id = c) <> 1 or exists (select 1 from public.couple_members where couple_id = c and left_at is not null) then raise exception 'Esa invitación ya no sirve. Pide otra.'; end if;
  select couple_id into mine from public.couple_members where user_id = uid and left_at is null;
  if mine is not null then
    if (select count(*) from public.couple_members where couple_id = mine) > 1 then raise exception 'Ya compartes gastos con alguien. Primero deja de compartir.'; end if;
    delete from public.couples where id = mine; -- una invitacion propia que nadie uso
  end if;
  insert into public.couple_members (couple_id, user_id, name) values (c, uid, trim(p_name));
  update public.couples set invite = null, invite_until = null where id = c;
  select name into who from public.couple_members where couple_id = c and user_id <> uid;
  return who;
end $$;

create function public.couple_leave() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c uuid;
begin
  select couple_id into c from public.couple_members where user_id = uid and left_at is null;
  if c is null then return; end if;
  update public.couple_members set left_at = now() where couple_id = c and user_id = uid;
  update public.couples set invite = null, invite_until = null where id = c;
  if not exists (select 1 from public.couple_members where couple_id = c and left_at is null) then delete from public.couples where id = c; end if;
end $$;
revoke execute on function public.couple_invite(text), public.couple_join(text, text), public.couple_leave() from public, anon;
grant execute on function public.couple_invite(text), public.couple_join(text, text), public.couple_leave() to authenticated;

-- resumen para el bot: pareja, saldo (positivo = te deben) y tu parte por categoria entre dos fechas
create function public.couple_summary(p_user uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('couple_id', me.couple_id, 'partner_id', o.user_id, 'partner', o.name,
    'balance', coalesce((select sum(case when e.payer = p_user then e.other_share else -e.other_share end) from public.shared_expenses e where e.couple_id = me.couple_id), 0),
    'cats', coalesce((select jsonb_object_agg(category, n) from (
      select e.category, sum(case when e.payer = p_user then e.amount - e.other_share else e.other_share end) n from public.shared_expenses e
      where e.couple_id = me.couple_id and e.kind = 'expense' and e.day >= p_from and e.day < p_to group by 1) q), '{}'::jsonb))
  from public.couple_members me join public.couple_members o on o.couple_id = me.couple_id and o.user_id <> me.user_id
  where me.user_id = p_user and me.left_at is null and o.left_at is null
$$;
revoke execute on function public.couple_summary(uuid, date, date) from public, anon, authenticated;
grant execute on function public.couple_summary(uuid, date, date) to service_role;
