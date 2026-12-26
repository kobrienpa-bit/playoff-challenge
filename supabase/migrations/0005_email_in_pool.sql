-- The sign-in screen asks this before it emails a link, so a mistyped address gets told so instead of "check your email".
-- It has to work signed out, so it answers for one address at a time and never returns anything about who it is:
-- true = a player or a pending invite, false = neither, null = too many tries (the screen then just sends the email).
create table public.email_checks (
  ip text not null,
  at timestamptz not null default now()
);
create index email_checks_at on public.email_checks (at);
alter table public.email_checks enable row level security;
revoke all on public.email_checks from public, anon, authenticated;

create function public.email_in_pool(p_email text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare
  addr text := lower(btrim(p_email));
  caller text := coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip', 'unknown');
begin
  delete from email_checks where at < now() - interval '1 hour';
  -- 30 an hour from one connection, 500 an hour from everyone.
  if (select count(*) from email_checks where ip = caller) >= 30 or (select count(*) from email_checks) >= 500 then
    return null;
  end if;
  insert into email_checks (ip) values (caller);
  if addr like '%@bots.invalid' then return false; end if;
  return exists (select 1 from invites where lower(btrim(email)) = addr)
      or exists (select 1 from players p join auth.users u on u.id = p.id where lower(u.email) = addr);
end $$;

revoke all on function public.email_in_pool(text) from public, anon, authenticated;
grant execute on function public.email_in_pool(text) to anon, authenticated;
