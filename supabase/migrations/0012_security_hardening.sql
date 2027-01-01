-- Security review, 2027-01-01. Nothing here changes how the pool plays.

-- 1. Only people Kevin has invited can get an account. Without this, anyone could ask the sign-in service directly
--    (skipping the app's own email check) to send sign-in emails to any address, and use up the daily email allowance.
--    It applies only to the sign-in service (supabase_auth_admin); the bot functions add their own users.
create function public.only_invited_sign_up() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if session_user = 'supabase_auth_admin'
     and not exists (select 1 from invites where lower(btrim(email)) = lower(btrim(new.email))) then
    raise exception 'That email is not in the pool.';
  end if;
  return new;
end $$;
revoke all on function public.only_invited_sign_up() from public, anon, authenticated;
create trigger only_invited_sign_up before insert on auth.users
  for each row execute function public.only_invited_sign_up();

-- 2. A signed-in player can call Chet and Buster 30 times an hour (the most anyone has done is 11). Every call costs money.
create function public.cap_chet_calls() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind is distinct from 'player' then return new; end if;
  if not (coalesce(new.calls_chet, false) or coalesce(new.calls_buster, false)) then return new; end if;
  if (select count(*) from chat_messages where player_id = new.player_id and kind = 'player'
        and (calls_chet or calls_buster) and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'You''ve called Chet and Buster 30 times this hour. Post without tagging them, or try again later.';
  end if;
  return new;
end $$;
revoke all on function public.cap_chet_calls() from public, anon, authenticated;
create trigger cap_chet_calls before insert on public.chat_messages
  for each row execute function public.cap_chet_calls();

-- 3. Phone alerts only go to the real alert services (Google, Apple, Mozilla, Microsoft), so a player can't register
--    some other address and have the server send requests to it.
create function public.check_push_endpoint() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/' then
    raise exception 'That device sign-up looks wrong.';
  end if;
  return new;
end $$;
revoke all on function public.check_push_endpoint() from public, anon, authenticated;
create trigger check_push_endpoint before insert or update of endpoint on public.push_subscriptions
  for each row execute function public.check_push_endpoint();

-- 4. Row security doesn't cover TRUNCATE. The app's API can't send one, but nobody signed in or out needs the right.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;

-- 5. Housekeeping from Supabase's security advisor: fixed search paths, and a trigger function nobody should call.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_bot_rand', 'push_money', 'push_num', 'push_when', 'push_lines', 'push_bet_label', 'place_text', 'cash_text')
  loop
    execute format('alter function %s set search_path = public', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname = 'guard_chet_heat'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
