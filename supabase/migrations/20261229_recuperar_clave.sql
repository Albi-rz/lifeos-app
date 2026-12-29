drop function public.phone_attempt(text);
create function public.phone_attempt(p_phone text, p_max int default 8) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  delete from public.phone_attempts where since < now() - interval '15 minutes';
  insert into public.phone_attempts as a (phone) values (p_phone)
  on conflict (phone) do update set tries = a.tries + 1 returning a.tries into n;
  return n <= p_max;
end $$;
revoke execute on function public.phone_attempt(text, int) from public, anon, authenticated;
grant execute on function public.phone_attempt(text, int) to service_role;

create function public.user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke execute on function public.user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.user_id_by_email(text) to service_role;
