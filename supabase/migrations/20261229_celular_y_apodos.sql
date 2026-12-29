alter table public.friends
  add column aliases text[] not null default '{}',
  add column phone text check (phone ~ '^\+[1-9][0-9]{7,14}$');

create table public.user_phones (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  phone text not null unique check (phone ~ '^\+[1-9][0-9]{7,14}$')
);
alter table public.user_phones enable row level security;
revoke all on public.user_phones from anon;
create policy "Solo tu celular" on public.user_phones for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table public.phone_attempts (
  phone text primary key,
  tries int not null default 1,
  since timestamptz not null default now()
);
alter table public.phone_attempts enable row level security;
revoke all on public.phone_attempts from anon, authenticated;

-- cuenta un intento; devuelve false si ya van mas de 8 en 15 minutos
create function public.phone_attempt(p_phone text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  delete from public.phone_attempts where since < now() - interval '15 minutes';
  insert into public.phone_attempts as a (phone) values (p_phone)
  on conflict (phone) do update set tries = a.tries + 1 returning a.tries into n;
  return n <= 8;
end $$;
revoke execute on function public.phone_attempt(text) from public, anon, authenticated;
grant execute on function public.phone_attempt(text) to service_role;
