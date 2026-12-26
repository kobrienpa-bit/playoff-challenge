-- ============================================================
-- Kickoff times follow the schedule feed (2026-12-26)
--
-- Bets lock at games.kickoff. This keeps that time right when a game is delayed or moved, with
-- nobody needing to have the app open:
--   kickoff_tick   pg_cron, every minute. Calls the kickoff-sync edge function when a check is due.
--   kickoff_claim  hands the function the games to check, and makes sure only one check runs at a time.
--   kickoff_apply  takes what the feed said and moves the kickoff, or doesn't.
--
-- How often: every upcoming game once an hour; a game within an hour of kickoff, or one that moved in
-- the last two hours, every minute.
--
-- What never moves: a game that has locked (bets are already showing), and a game whose kickoff a
-- commissioner changed by hand after adding it (kickoff_auto = false, set by the trigger below).
-- ============================================================

alter table public.games add column if not exists kickoff_auto boolean not null default true;

create table if not exists public.kickoff_checks (
  id         boolean primary key default true check (id),
  checked_at timestamptz not null default 'epoch', -- last check of any kind
  full_at    timestamptz not null default 'epoch', -- last hourly check of every upcoming game
  ok         boolean
);
insert into public.kickoff_checks default values on conflict do nothing;

-- An earlier kickoff the feed has shown once. It has to show it twice before the game moves.
create table if not exists public.kickoff_seen (
  game_id int primary key references public.games on delete cascade,
  kickoff timestamptz,
  seen_at timestamptz not null default now()
);

create table if not exists public.kickoff_log (
  id          bigserial primary key,
  game_id     int not null references public.games on delete cascade,
  old_kickoff timestamptz not null,
  new_kickoff timestamptz not null,
  by_feed     boolean not null,
  at          timestamptz not null default now()
);
create index if not exists kickoff_log_game on public.kickoff_log (game_id, at);

-- Server only.
alter table public.kickoff_checks enable row level security;
alter table public.kickoff_seen enable row level security;
alter table public.kickoff_log enable row level security;
revoke all on public.kickoff_checks, public.kickoff_seen, public.kickoff_log from anon, authenticated, public;

create or replace function public.track_kickoff() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_feed boolean := coalesce(current_setting('pool.kickoff_by_feed', true), '') = 'on';
begin
  -- The time typed when a game is added is only a starting point: check it on the next tick.
  if tg_op = 'INSERT' then
    update kickoff_checks set full_at = 'epoch' where id;
    return new;
  end if;
  if new.kickoff is distinct from old.kickoff then
    -- A time set by hand wins over the feed from then on.
    if not v_feed then new.kickoff_auto := false; end if;
    insert into kickoff_log (game_id, old_kickoff, new_kickoff, by_feed) values (new.id, old.kickoff, new.kickoff, v_feed);
    -- Pushed back: the "closes in 30 minutes" alert is due again before the new time.
    if new.kickoff >= old.kickoff + interval '20 minutes' then
      update push_events set dedupe = dedupe || ':moved:' || id, sent_at = coalesce(sent_at, now())
       where dedupe = 'closing:' || new.id;
    end if;
  end if;
  -- Back on the schedule: check it on the next tick, not in an hour.
  if new.kickoff_auto and not old.kickoff_auto then
    update kickoff_checks set full_at = 'epoch' where id;
  end if;
  return new;
end $$;
create or replace trigger track_kickoff before update on public.games
  for each row execute function public.track_kickoff();
create or replace trigger track_new_kickoff after insert on public.games
  for each row execute function public.track_kickoff();

-- The games to check now. p_all: every upcoming game, not only the ones that need a check each minute.
create or replace function public.kickoff_due(p_all boolean) returns setof public.games
language sql stable security definer set search_path = public as $$
  select g.* from games g
   where g.status in ('draft', 'open') and g.kickoff_auto
     and g.kickoff > now() and g.kickoff < now() + interval '14 days'
     and (p_all
       or g.kickoff <= now() + interval '61 minutes'
       or exists (select 1 from kickoff_seen s where s.game_id = g.id and s.kickoff is not null and s.seen_at > now() - interval '10 minutes')
       or exists (select 1 from kickoff_log l where l.game_id = g.id and l.by_feed and l.at > now() - interval '2 hours'))
   order by g.kickoff, g.id;
$$;

create or replace function public.kickoff_tick() returns void
language plpgsql security definer set search_path = public as $$
declare v_all boolean := (select full_at <= now() - interval '59 minutes 30 seconds' from kickoff_checks);
begin
  if exists (select 1 from public.kickoff_due(v_all)) then
    perform net.http_post(
      url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/kickoff-sync',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 30000);
  end if;
end $$;

create or replace function public.kickoff_claim() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c kickoff_checks; v_all boolean;
begin
  select * into c from kickoff_checks where id for update;
  if c.checked_at > now() - interval '40 seconds' then return null; end if;
  v_all := c.full_at <= now() - interval '59 minutes 30 seconds';
  -- Until kickoff_apply reports back, an hourly check counts as failed and is tried again in five minutes.
  update kickoff_checks set checked_at = now(), ok = null,
    full_at = case when v_all then now() - interval '55 minutes' else full_at end where id;
  return jsonb_build_object('all', v_all, 'games', coalesce((
    select jsonb_agg(jsonb_build_object('id', g.id, 'away_team', g.away_team, 'home_team', g.home_team, 'kickoff', g.kickoff))
      from public.kickoff_due(v_all) g), '[]'::jsonb));
end $$;

-- p_rows: [{game_id, start, state}], state 'pre' (not started) or 'in' (being played).
create or replace function public.kickoff_apply(p_rows jsonb, p_all boolean, p_ok boolean)
returns setof public.kickoff_log
language plpgsql security definer set search_path = public as $$
declare r record; g games; s kickoff_seen; v_now timestamptz; v_to timestamptz;
begin
  update kickoff_checks set ok = p_ok, full_at = case when p_all and p_ok then now() else full_at end where id;
  for r in select * from jsonb_to_recordset(p_rows) as x(game_id int, start timestamptz, state text) loop
    select * into g from games where id = r.game_id for update;
    v_now := clock_timestamp();
    -- Locked, scored, kicked off, or set by a commissioner: leave it.
    continue when not found or g.status not in ('draft', 'open') or not g.kickoff_auto or g.kickoff <= v_now;
    -- The wrong game, or a placeholder: nothing the NFL plays kicks off between midnight and 9 AM Eastern.
    continue when r.start is null or abs(extract(epoch from r.start - g.kickoff)) > 4 * 86400
      or extract(hour from r.start at time zone 'America/New_York') < 9;

    if r.state = 'in' then v_to := least(r.start, v_now);           -- it's being played, whatever the clock says
    elsif r.state = 'pre' and r.start > v_now then v_to := r.start;
    else continue;                                                  -- "not started" at a time already past: unclear
    end if;

    if v_to = g.kickoff then
      update kickoff_seen set kickoff = null where game_id = g.id and kickoff is not null;
      continue;
    end if;

    -- Moving earlier can lock a game, and a locked game stays locked. So one odd reading isn't enough,
    -- unless the game is about to start anyway and the feed says it has.
    if v_to < g.kickoff and not (r.state = 'in' and g.kickoff <= v_now + interval '30 minutes') then
      select * into s from kickoff_seen where game_id = g.id;
      if not found or s.kickoff is distinct from r.start or s.seen_at < v_now - interval '10 minutes' then
        insert into kickoff_seen (game_id, kickoff, seen_at) values (g.id, r.start, v_now)
          on conflict (game_id) do update set kickoff = excluded.kickoff, seen_at = excluded.seen_at;
        continue;
      end if;
    end if;

    perform set_config('pool.kickoff_by_feed', 'on', true);
    update games set kickoff = v_to where id = g.id;
    perform set_config('pool.kickoff_by_feed', '', true);
    update kickoff_seen set kickoff = null where game_id = g.id;
    return query select * from kickoff_log l where l.game_id = g.id order by l.id desc limit 1;
  end loop;
end $$;

revoke all on function public.track_kickoff(), public.kickoff_due(boolean), public.kickoff_tick(), public.kickoff_claim(),
  public.kickoff_apply(jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.kickoff_claim(), public.kickoff_apply(jsonb, boolean, boolean) to service_role;

-- Every minute. (Scheduling a name that exists replaces it.)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('kickoff-tick', '* * * * *', 'select public.kickoff_tick()');
  end if;
end $$;
