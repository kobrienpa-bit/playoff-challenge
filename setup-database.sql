-- NFL Playoff Pool: schema, rules and security.
-- All betting rules are enforced in the database, so nobody can get around them
-- by poking at the app. Kevin (admin) does everything else through table writes
-- guarded by row level security.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.pool_settings (
  id                boolean primary key default true check (id), -- single row
  pool_name         text    not null default 'NFL Playoff Challenge',
  starting_bankroll numeric not null default 200,
  entry_fee         numeric not null default 40,
  payment_note      text    not null default 'Pay Kevin: cash, PayPal (kevinobrien1777) or Venmo (@Rachelle-Obrien-1)'
);
insert into public.pool_settings default values;

-- Emails Kevin has invited. Only these people get a player record when they sign in.
create table public.invites (
  email        text primary key check (email = lower(email)),
  display_name text not null,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now()
);

create table public.players (
  id           uuid primary key references auth.users on delete cascade,
  display_name text not null,
  is_admin     boolean not null default false,
  disqualified boolean not null default false,
  paid         boolean not null default false,
  created_at   timestamptz not null default now()
);

create table public.rounds (
  id                 serial primary key,
  name               text    not null,
  sort_order         int     not null,
  min_bet            numeric not null check (min_bet >= 0),
  missed_penalty     numeric not null default 0 check (missed_penalty >= 0),
  disqualify_on_miss boolean not null default false
);

create table public.games (
  id         serial primary key,
  round_id   int not null references public.rounds on delete restrict,
  away_team  text not null,
  home_team  text not null,
  kickoff    timestamptz not null,
  spread     numeric,          -- home team's line, e.g. -3.5 means home favored by 3.5
  total      numeric,          -- over/under
  status     text not null default 'draft'
             check (status in ('draft', 'open', 'locked', 'final')),
  away_score int,
  home_score int,
  created_at timestamptz not null default now()
);
create index on public.games (round_id);

create table public.bets (
  id         bigserial primary key,
  player_id  uuid not null references public.players on delete cascade,
  game_id    int  not null references public.games on delete cascade,
  bet_type   text not null check (bet_type in ('spread', 'total')),
  pick       text not null check (pick in ('home', 'away', 'over', 'under')),
  amount     numeric not null check (amount > 0),
  line       numeric not null, -- line locked in at bet time, from the pick's point of view
  result     text not null default 'pending'
             check (result in ('pending', 'win', 'loss', 'push', 'void')),
  net        numeric not null default 0, -- bankroll change once settled
  all_in     boolean not null default false, -- bet everything left because they were under the round minimum
  entered_by uuid references public.players, -- set when Kevin enters it for someone
  created_at timestamptz not null default now(),
  check ((bet_type = 'spread' and pick in ('home', 'away'))
      or (bet_type = 'total'  and pick in ('over', 'under')))
);
create index on public.bets (player_id);
create index on public.bets (game_id);
create index on public.bets (entered_by);

-- Penalties and any manual corrections Kevin makes to a bankroll.
create table public.adjustments (
  id         bigserial primary key,
  player_id  uuid not null references public.players on delete cascade,
  round_id   int references public.rounds on delete set null,
  kind       text not null default 'manual' check (kind in ('penalty', 'manual')),
  amount     numeric not null,
  reason     text not null,
  created_at timestamptz not null default now()
);
create index on public.adjustments (player_id);
create index on public.adjustments (round_id);

create table public.announcements (
  id         bigserial primary key,
  body       text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from players where id = auth.uid()), false);
$$;

create or replace function public.is_player() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from players where id = auth.uid());
$$;

-- Betting is closed once Kevin locks the game or the game has kicked off.
create or replace function public.game_is_open(g public.games) returns boolean
language sql stable set search_path = public as $$
  select g.status = 'open' and now() < g.kickoff;
$$;

-- Settled bankroll (no pending bets) for one player.
create or replace function public.settled_bankroll(p_player uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select (select starting_bankroll from pool_settings)
       + coalesce((select sum(net) from bets where player_id = p_player and result <> 'pending'), 0)
       + coalesce((select sum(amount) from adjustments where player_id = p_player), 0);
$$;

create or replace function public.pending_total(p_player uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from bets where player_id = p_player and result = 'pending';
$$;

-- ---------------------------------------------------------------------------
-- Sign-in: invited emails get a player record automatically
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv invites;
begin
  select * into inv from invites where email = lower(new.email);
  if found then
    insert into players (id, display_name, is_admin)
    values (new.id, inv.display_name, inv.is_admin)
    on conflict (id) do nothing;
  end if;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- If Kevin invites someone who already signed in once, link them right away.
create or replace function public.handle_new_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into players (id, display_name, is_admin)
  select u.id, new.display_name, new.is_admin from auth.users u
  where lower(u.email) = new.email
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_invite_created
  after insert on public.invites
  for each row execute function public.handle_new_invite();

-- ---------------------------------------------------------------------------
-- Placing bets (all rules live here)
-- ---------------------------------------------------------------------------

create or replace function public._place_bet(
  p_player uuid, p_game int, p_type text, p_pick text, p_amount numeric,
  p_entered_by uuid, p_skip_time_check boolean
) returns public.bets
language plpgsql security definer set search_path = public as $$
declare
  pl        players;
  g         games;
  r         rounds;
  available numeric;
  v_line    numeric;
  so_far    numeric; -- what this player already has on this round
  needed    numeric; -- still needed to reach the round minimum
  v_all_in  boolean := false;
  b         bets;
begin
  -- Lock the player row so two quick taps can't both spend the same money.
  select * into pl from players where id = p_player for update;
  if not found then raise exception 'You are not in the pool yet. Ask Kevin to invite you.'; end if;
  if pl.disqualified then raise exception 'This player has been disqualified.'; end if;

  select * into g from games where id = p_game;
  if not found or g.status = 'draft' then raise exception 'That game is not available.'; end if;
  select * into r from rounds where id = g.round_id;

  if not p_skip_time_check and not public.game_is_open(g) then
    raise exception 'Betting is closed for % at %.', g.away_team, g.home_team;
  end if;
  if g.status = 'final' then raise exception 'That game is already final.'; end if;

  if p_type = 'spread' then
    if p_pick not in ('home', 'away') then raise exception 'Pick a team for a spread bet.'; end if;
    if g.spread is null then raise exception 'No spread has been posted for this game.'; end if;
    v_line := case when p_pick = 'home' then g.spread else -g.spread end;
  elsif p_type = 'total' then
    if p_pick not in ('over', 'under') then raise exception 'Pick over or under.'; end if;
    if g.total is null then raise exception 'No over/under has been posted for this game.'; end if;
    v_line := g.total;
  else
    raise exception 'Unknown bet type.';
  end if;

  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount.'; end if;
  if p_amount <> round(p_amount, 2) then raise exception 'Amounts can only go to the cent.'; end if;

  -- No hedging: can't take both sides of the same line.
  if exists (select 1 from bets
             where player_id = p_player and game_id = p_game and bet_type = p_type
               and pick <> p_pick and result <> 'void') then
    raise exception 'No hedging: you already have the other side of this line.';
  end if;

  available := public.settled_bankroll(p_player) - public.pending_total(p_player);
  if available <= 0 then raise exception 'You have no money left to bet.'; end if;
  if p_amount > available then
    raise exception 'You only have $% available.', to_char(available, 'FM999999990.00');
  end if;
  -- The round minimum applies to all of a player's bets in the round combined.
  so_far := coalesce((select sum(b2.amount) from bets b2 join games g2 on g2.id = b2.game_id
                      where b2.player_id = p_player and g2.round_id = r.id and b2.result <> 'void'), 0);
  needed := greatest(r.min_bet - so_far, 0);

  if needed > 0 and available < needed then
    -- Not enough left to reach the minimum: the bet has to be everything they have.
    if p_amount <> available then
      raise exception 'You have less than the $% round minimum, so you must bet everything you have left ($%).',
        to_char(r.min_bet, 'FM999999990'), to_char(available, 'FM999999990.00');
    end if;
    v_all_in := true;
  elsif needed > 0 and p_amount < needed and not exists (
      select 1 from games g3
      where g3.round_id = r.id and g3.id <> p_game and g3.status = 'open' and g3.kickoff > now()) then
    -- Last game left in the round: this bet has to bring the round total up to the minimum.
    raise exception 'This is the last game you can bet on in the %. Your bets this round need to add up to at least $%, so bet at least $% here.',
      r.name, to_char(r.min_bet, 'FM999999990'), to_char(needed, 'FM999999990.00');
  end if;

  -- A second bet on the same side at the same line adds to the first one instead of making a duplicate.
  -- (If the line has moved since, it really is a different bet and stays separate.)
  update bets set amount = amount + p_amount, all_in = all_in or v_all_in
   where id = (select id from bets
                where player_id = p_player and game_id = p_game and bet_type = p_type
                  and pick = p_pick and line = v_line and result = 'pending'
                order by id limit 1)
  returning * into b;
  if found then return b; end if;

  insert into bets (player_id, game_id, bet_type, pick, amount, line, entered_by, all_in)
  values (p_player, p_game, p_type, p_pick, p_amount, v_line, p_entered_by, v_all_in)
  returning * into b;
  return b;
end $$;

revoke all on function public._place_bet(uuid, int, text, text, numeric, uuid, boolean) from public, anon, authenticated;

-- Players bet for themselves.
create or replace function public.place_bet(p_game int, p_type text, p_pick text, p_amount numeric)
returns public.bets
language plpgsql security definer set search_path = public as $$
begin
  return public._place_bet(auth.uid(), p_game, p_type, p_pick, p_amount, null, false);
end $$;

-- Kevin enters a bet for a player (e.g. one that came in by text). He can choose to
-- allow it after kickoff, for a bet that was texted in on time.
create or replace function public.admin_place_bet(
  p_player uuid, p_game int, p_type text, p_pick text, p_amount numeric, p_allow_late boolean default false
) returns public.bets
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  return public._place_bet(p_player, p_game, p_type, p_pick, p_amount, auth.uid(), p_allow_late);
end $$;

-- Players can cancel their own bet while the game is still open.
create or replace function public.cancel_bet(p_bet bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b bets; g games;
begin
  select * into b from bets where id = p_bet;
  if not found or (b.player_id <> auth.uid() and not public.is_admin()) then
    raise exception 'Bet not found.';
  end if;
  select * into g from games where id = b.game_id;
  if not public.is_admin() and not public.game_is_open(g) then
    raise exception 'Betting is closed for this game, so the bet stands.';
  end if;
  if b.result <> 'pending' then raise exception 'That bet is already settled.'; end if;
  delete from bets where id = p_bet;
end $$;

-- ---------------------------------------------------------------------------
-- Commissioner actions
-- ---------------------------------------------------------------------------

-- Enter the final score and settle every bet on the game. Safe to run again to fix a score.
create or replace function public.finalize_game(p_game int, p_away int, p_home int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  if p_away is null or p_home is null or p_away < 0 or p_home < 0 then
    raise exception 'Enter both scores.';
  end if;

  update games set away_score = p_away, home_score = p_home, status = 'final' where id = p_game;
  if not found then raise exception 'Game not found.'; end if;

  update bets b set
    result = s.result,
    net = case s.result when 'win' then b.amount when 'loss' then -b.amount else 0 end
  from (
    select id,
      case
        when sign(edge) > 0 then 'win'
        when sign(edge) < 0 then 'loss'
        else 'push'
      end as result
    from (
      select id,
        case
          when bet_type = 'spread' and pick = 'home' then (p_home - p_away) + line
          when bet_type = 'spread' and pick = 'away' then (p_away - p_home) + line
          when bet_type = 'total'  and pick = 'over'  then (p_home + p_away) - line
          when bet_type = 'total'  and pick = 'under' then line - (p_home + p_away)
        end as edge
      from bets where game_id = p_game and result <> 'void'
    ) e
  ) s
  where b.id = s.id;
end $$;

-- Undo a final score (back to locked, bets back to pending).
create or replace function public.reopen_game(p_game int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  update games set status = 'locked', away_score = null, home_score = null where id = p_game;
  update bets set result = 'pending', net = 0 where game_id = p_game and result <> 'void';
end $$;

-- Charge the missed-bet penalty for a round to everyone whose bets in it add up to
-- less than the round minimum (including no bets at all). Going all-in counts as
-- meeting it. Safe to run again: it replaces the round's earlier penalties. Players
-- who are already broke are skipped, and a penalty never takes a bankroll below $0.
create or replace function public.apply_missed_bet_penalties(p_round int)
returns table (player_name text, outcome text)
language plpgsql security definer set search_path = public as $$
declare r rounds; p record; bank numeric; pen numeric;
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  perform public.guard_penalties(p_round);
  select * into r from rounds where id = p_round;
  if not found then raise exception 'Round not found.'; end if;

  delete from adjustments where round_id = p_round and kind = 'penalty';

  for p in
    select pl.* from players pl
    where not pl.disqualified
      and not exists (select 1 from bets b join games g on g.id = b.game_id
                      where b.player_id = pl.id and g.round_id = p_round and b.result <> 'void' and b.all_in)
      and coalesce((select sum(b.amount) from bets b join games g on g.id = b.game_id
                    where b.player_id = pl.id and g.round_id = p_round and b.result <> 'void'), 0) < r.min_bet
    order by pl.display_name
  loop
    bank := public.settled_bankroll(p.id);
    if bank <= 0 then continue; end if;
    if r.disqualify_on_miss then
      update players set disqualified = true where id = p.id;
      player_name := p.display_name; outcome := 'disqualified'; return next;
    elsif r.missed_penalty > 0 then
      pen := least(r.missed_penalty, bank);
      insert into adjustments (player_id, round_id, kind, amount, reason)
      values (p.id, p_round, 'penalty', -pen, 'Under the round minimum: ' || r.name);
      player_name := p.display_name; outcome := '-$' || to_char(pen, 'FM999999990.00'); return next;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Leaderboard (everyone can see bankrolls; individual open bets stay private)
-- ---------------------------------------------------------------------------

-- When a player ran out of money: the first moment their settled bankroll hit zero and never came back.
-- A bet counts at its game's kickoff, so everyone who busts in the same game busts together.
create or replace function public.busted_at(p_player uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  with ev as (
    select g.kickoff as t, b.net as amt
      from bets b join games g on g.id = b.game_id
     where b.player_id = p_player and b.result not in ('pending', 'void')
    union all
    select a.created_at, a.amount from adjustments a where a.player_id = p_player
  ), run as (
    select t, (select starting_bankroll from pool_settings) + sum(amt) over (order by t) as bal from ev
  )
  select min(t) from run
   where bal <= 0 and t > coalesce((select max(t) from run where bal > 0), '-infinity'::timestamptz);
$$;
revoke all on function public.busted_at(uuid) from public, anon, authenticated;

create or replace function public.get_standings()
returns table (player_id uuid, display_name text, bankroll numeric, pending numeric,
               bets_open int, record text, disqualified boolean, rank bigint)
language sql stable security definer set search_path = public as $$
  with s as (
    select p.id, p.display_name, p.disqualified,
      public.settled_bankroll(p.id) as bankroll,
      -- Only bets on games that have kicked off count here, so nobody can see
      -- what others have riding on games that haven't started.
      (select coalesce(sum(b.amount), 0) from bets b join games g on g.id = b.game_id
        where b.player_id = p.id and b.result = 'pending'
          and (g.kickoff <= now() or g.status = 'locked')) as pending,
      (select count(*) from bets b join games g on g.id = b.game_id
        where b.player_id = p.id and b.result = 'pending'
          and (g.kickoff <= now() or g.status = 'locked'))::int as bets_open,
      (select count(*) filter (where result = 'win') || '-' ||
              count(*) filter (where result = 'loss') ||
              case when count(*) filter (where result = 'push') > 0
                   then '-' || count(*) filter (where result = 'push') else '' end
         from bets b where b.player_id = p.id) as record
    from players p
  )
  select id, display_name, bankroll, pending, bets_open, record, disqualified,
         -- Highest bankroll first. Among players who are out of money, whoever busted first is lowest;
         -- players who busted in the same game share a place.
         case when disqualified then null
              else rank() over (partition by disqualified
                                order by greatest(bankroll, 0) desc,
                                         case when bankroll <= 0 then public.busted_at(id) end desc nulls last) end
  from s
  where public.is_player() or auth.role() = 'service_role'  -- Chet (chet-chat edge fn) reads standings as service_role (2026-12-20)
  order by disqualified, greatest(bankroll, 0) desc,
           case when bankroll <= 0 then public.busted_at(id) end desc nulls last, display_name;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.pool_settings enable row level security;
alter table public.invites       enable row level security;
alter table public.players       enable row level security;
alter table public.rounds        enable row level security;
alter table public.games         enable row level security;
alter table public.bets          enable row level security;
alter table public.adjustments   enable row level security;
alter table public.announcements enable row level security;

create policy "players read settings" on public.pool_settings for select to authenticated using (public.is_player());
create policy "admin edits settings"  on public.pool_settings for update to authenticated using (public.is_admin());

create policy "admin manages invites" on public.invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "players see players" on public.players for select to authenticated using (public.is_player());
create policy "admin manages players" on public.players for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "players see rounds" on public.rounds for select to authenticated using (public.is_player());
create policy "admin manages rounds" on public.rounds for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "players see released games" on public.games for select to authenticated
  using (public.is_admin() or (public.is_player() and status <> 'draft'));
create policy "admin manages games" on public.games for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Your own bets always; everyone's bets once that game has kicked off or locked.
create policy "see own bets and closed games" on public.bets for select to authenticated
  using (
    public.is_admin()
    or player_id = auth.uid()
    or (public.is_player() and exists (
          select 1 from public.games g where g.id = game_id
          and (g.status in ('locked', 'final') or now() >= g.kickoff)))
  );
-- Bets are only created through place_bet/admin_place_bet. Kevin can edit or void directly.
create policy "admin edits bets" on public.bets for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "admin deletes bets" on public.bets for delete to authenticated using (public.is_admin());

create policy "players see adjustments" on public.adjustments for select to authenticated using (public.is_player());
create policy "admin manages adjustments" on public.adjustments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "players read announcements" on public.announcements for select to authenticated using (public.is_player());
create policy "admin manages announcements" on public.announcements for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Nothing for signed-out visitors.
-- Newer Supabase projects don't grant table access by default. RLS above still decides what each person sees.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._place_bet(uuid, int, text, text, numeric, uuid, boolean) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.handle_new_invite() from authenticated;
revoke execute on function public.busted_at(uuid) from authenticated;

-- ---------------------------------------------------------------------------
-- Default rounds (Kevin can edit)
-- ---------------------------------------------------------------------------

insert into public.rounds (name, sort_order, min_bet, missed_penalty, disqualify_on_miss) values
  ('Wild Card Round',          1, 10,  25, false),
  ('Divisional Round',         2, 10,  50, false),
  ('Conference Championships', 3, 25, 100, false),
  ('Super Bowl',               4, 25,   0, true);
-- The College Football Championship game goes into whichever round shares its weekend.

-- Commissioners
insert into public.invites (email, display_name, is_admin) values
  ('commissioner@example.com', 'Kevin', true),
  ('admin@example.com', 'Ty', true);

-- ---------------------------------------------------------------------------
-- Saved copies of the Claude-written live summary (one per state of the live bets).
-- Only the live-summary edge function touches this table; players have no access.
-- ---------------------------------------------------------------------------
create table if not exists public.live_summaries (
  sig        text primary key,
  lines      jsonb,
  created_at timestamptz not null default now()
);
alter table public.live_summaries enable row level security;
revoke all on public.live_summaries from anon, authenticated, public;
grant all on public.live_summaries to service_role;

-- ---------------------------------------------------------------------------
-- Live scores (display only). Written by the live-scores edge function from a public score feed.
-- They never settle a bet: the commissioner still confirms every final score.
-- ---------------------------------------------------------------------------
create table if not exists public.live_scores (
  game_id    int primary key references public.games on delete cascade,
  away_score int  not null,
  home_score int  not null,
  state      text not null,          -- 'in' while playing, 'post' once the feed says it is over
  detail     text not null default '', -- e.g. "8:42 - 3rd"
  source_id  text,
  updated_at timestamptz not null default now()
);
alter table public.live_scores enable row level security;
revoke all on public.live_scores from anon, authenticated, public;
grant select on public.live_scores to authenticated;
grant all on public.live_scores to service_role;
drop policy if exists live_scores_read on public.live_scores;
create policy live_scores_read on public.live_scores for select to authenticated using (true);

-- When the feed was last checked, so the whole pool shares one check every 45 seconds.
create table if not exists public.live_score_checks (
  id         boolean primary key default true check (id),
  checked_at timestamptz not null default 'epoch',
  ok         boolean
);
insert into public.live_score_checks default values on conflict do nothing;
alter table public.live_score_checks enable row level security;
revoke all on public.live_score_checks from anon, authenticated, public;
grant all on public.live_score_checks to service_role;

-- ---------------------------------------------------------------------------
-- Blocking a commissioner from seeing pending bets
--
-- A commissioner can normally see every bet, including bets on games that have not
-- kicked off. Another commissioner can block that, so a commissioner who is still in
-- the running can't look at what the others have riding. Only a different commissioner
-- who is not blocked can lift it. A blocked commissioner keeps every other power except
-- the ones that would get around the block.
-- ---------------------------------------------------------------------------

alter table public.players add column if not exists bets_blocked boolean not null default false;
alter table public.players add column if not exists bets_blocked_by uuid references public.players(id) on delete set null;

-- A commissioner whose view of pending bets has been blocked.
create or replace function public.is_blocked_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin and bets_blocked from players where id = auth.uid()), false);
$$;

-- A commissioner who may see every bet.
create or replace function public.sees_all_bets() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin and not bets_blocked from players where id = auth.uid()), false);
$$;

create or replace function public.game_has_started(p_game int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from games g where g.id = p_game and (g.status in ('locked', 'final') or now() >= g.kickoff));
$$;

-- Bets: a blocked commissioner sees, edits and deletes only what any player could see.
drop policy if exists "see own bets and closed games" on public.bets;
create policy "see own bets and closed games" on public.bets for select to authenticated
  using (
    public.sees_all_bets()
    or player_id = auth.uid()
    or (public.is_player() and public.game_has_started(game_id))
  );
drop policy if exists "admin edits bets" on public.bets;
create policy "admin edits bets" on public.bets for update to authenticated
  using (public.is_admin() and (public.sees_all_bets() or player_id = auth.uid() or public.game_has_started(game_id)))
  with check (public.is_admin());
drop policy if exists "admin deletes bets" on public.bets;
create policy "admin deletes bets" on public.bets for delete to authenticated
  using (public.is_admin() and (public.sees_all_bets() or player_id = auth.uid() or public.game_has_started(game_id)));

-- Block or unblock another commissioner.
create or replace function public.set_bets_block(p_player uuid, p_blocked boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- The rules themselves live in guard_players below, so they hold for direct edits too.
  update players set bets_blocked = p_blocked where id = p_player;
  if not found then raise exception 'Player not found.'; end if;
end $$;

-- Rules for changing players. Changes made from the database dashboard (no signed-in user) are not limited.
create or replace function public.guard_players() returns trigger
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); me_admin boolean; me_blocked boolean;
begin
  if me is null then return coalesce(new, old); end if;
  select is_admin, bets_blocked into me_admin, me_blocked from players where id = me;
  me_admin := coalesce(me_admin, false); me_blocked := coalesce(me_blocked, false);

  if tg_op = 'INSERT' then
    if me_admin and me_blocked and new.is_admin then
      raise exception 'While your view of pending bets is blocked, you can''t make anyone a commissioner.';
    end if;
    new.bets_blocked := false; new.bets_blocked_by := null;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.is_admin and old.id <> me and me_blocked then
      raise exception 'While your view of pending bets is blocked, you can''t remove a commissioner.';
    end if;
    if old.is_admin and not old.bets_blocked
       and not exists (select 1 from players where is_admin and not bets_blocked and id <> old.id) then
      raise exception 'The pool needs at least one commissioner who can see every bet.';
    end if;
    return old;
  end if;

  if new.is_admin is distinct from old.is_admin and me_blocked then
    raise exception 'While your view of pending bets is blocked, you can''t change who is a commissioner.';
  end if;

  if new.bets_blocked is distinct from old.bets_blocked then
    -- Any commissioner can block or unblock another one, even while blocked themselves (Ty's rule, 2026-12-14),
    -- so both can be blocked at once; either can then unblock the other when a bet needs fixing.
    if not me_admin then
      raise exception 'Only a commissioner can do that.';
    end if;
    if new.id = me then raise exception 'You can''t block or unblock yourself. Another commissioner has to do it.'; end if;
    if new.bets_blocked and not new.is_admin then raise exception 'Only a commissioner can be blocked.'; end if;
    new.bets_blocked_by := case when new.bets_blocked then me end;
  elsif new.bets_blocked_by is distinct from old.bets_blocked_by then
    new.bets_blocked_by := old.bets_blocked_by;
  end if;

  if old.is_admin and not new.is_admin then
    if not old.bets_blocked
       and not exists (select 1 from players where is_admin and not bets_blocked and id <> old.id) then
      raise exception 'The pool needs at least one commissioner who can see every bet. Make someone else a commissioner, or unblock one, first.';
    end if;
    -- The block only means something for a commissioner.
    new.bets_blocked := false; new.bets_blocked_by := null;
  end if;
  return new;
end $$;

drop trigger if exists guard_players on public.players;
create trigger guard_players before insert or update or delete on public.players
  for each row execute function public.guard_players();

-- A blocked commissioner can't invite a new commissioner (who could then unblock them).
create or replace function public.guard_invites() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_admin and public.is_blocked_admin() and (tg_op = 'INSERT' or not old.is_admin) then
    raise exception 'While your view of pending bets is blocked, you can''t invite a commissioner.';
  end if;
  return new;
end $$;

drop trigger if exists guard_invites on public.invites;
create trigger guard_invites before insert or update on public.invites
  for each row execute function public.guard_invites();

-- Bets become visible to everyone when a game locks or kicks off, so a blocked commissioner
-- can't lock a game early, score it early, or pull its kickoff forward.
create or replace function public.guard_games() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_blocked_admin() and old.status not in ('locked', 'final') and old.kickoff > now() then
    if new.status in ('locked', 'final') then
      raise exception 'While your view of pending bets is blocked, you can''t lock or score a game before it kicks off.';
    end if;
    if new.kickoff < old.kickoff then
      raise exception 'While your view of pending bets is blocked, you can''t move a kickoff earlier.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_games on public.games;
create trigger guard_games before update on public.games
  for each row execute function public.guard_games();

-- Entering a bet for someone else checks it against their other bets, and the answers
-- would give those bets away. A blocked commissioner can still enter bets for others
-- (Ty's rule, 2026-12-14): the bet is checked as usual, but a rule that depends on the
-- player's other bets fails with one general message, and the saved bet isn't returned.
create or replace function public.admin_place_bet(
  p_player uuid, p_game int, p_type text, p_pick text, p_amount numeric, p_allow_late boolean default false
) returns public.bets
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  if public.is_blocked_admin() and p_player <> auth.uid() then
    begin
      perform public._place_bet(p_player, p_game, p_type, p_pick, p_amount, auth.uid(), p_allow_late);
    exception when raise_exception then
      if sqlerrm like 'No hedging%' or sqlerrm like 'You have no money%' or sqlerrm like 'You only have%'
         or sqlerrm like '%round minimum%' or sqlerrm like 'This is the last game%' then
        raise exception 'That bet breaks a pool rule for this player (their bankroll, the round minimum, or betting both sides). Your view of their bets is blocked, so check with the player or another commissioner.';
      end if;
      raise;
    end;
    return null;
  end if;
  return public._place_bet(p_player, p_game, p_type, p_pick, p_amount, auth.uid(), p_allow_late);
end $$;

create or replace function public.cancel_bet(p_bet bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b bets; g games;
begin
  select * into b from bets where id = p_bet;
  if not found or (b.player_id <> auth.uid() and not public.is_admin())
     or (b.player_id <> auth.uid() and public.is_blocked_admin() and not public.game_has_started(b.game_id)) then
    raise exception 'Bet not found.';
  end if;
  select * into g from games where id = b.game_id;
  if not public.is_admin() and not public.game_is_open(g) then
    raise exception 'Betting is closed for this game, so the bet stands.';
  end if;
  if b.result <> 'pending' then raise exception 'That bet is already settled.'; end if;
  delete from bets where id = p_bet;
end $$;

-- The list of who is under the minimum would hint at bets on games that haven't started.
create or replace function public.guard_penalties(p_round int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.is_blocked_admin() and exists (
       select 1 from games g where g.round_id = p_round and not public.game_has_started(g.id)) then
    raise exception 'Your view of pending bets is blocked, so you can''t charge penalties until every game in the round has kicked off.';
  end if;
end $$;

-- A player's total of pending bets includes games that haven't started: for the database's own use only.
revoke execute on function public.pending_total(uuid) from authenticated, anon, public;
revoke execute on function public.guard_players() from authenticated, anon, public;
revoke execute on function public.guard_invites() from authenticated, anon, public;
revoke execute on function public.guard_games() from authenticated, anon, public;
revoke execute on function public.guard_penalties(int) from authenticated, anon, public;
grant execute on function public.is_blocked_admin(), public.sees_all_bets(), public.game_has_started(int), public.set_bets_block(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Final scores from the score feed
--
-- Once the feed has shown the same final score for ten minutes, the game is scored and its
-- bets are settled without waiting for the commissioner. A commissioner can still correct the
-- score afterwards (finalize_game settles again). If a commissioner undoes a final, the feed
-- leaves that game alone from then on.
-- ---------------------------------------------------------------------------
alter table public.games add column if not exists auto_score boolean not null default true;       -- the feed may score this game
alter table public.games add column if not exists scored_by_feed boolean not null default false;  -- its final came from the feed
alter table public.live_scores add column if not exists final_since timestamptz;                  -- since when the feed has shown this final score

-- Settle every bet on a game for a final score. For the database's own use.
create or replace function public._settle_game(p_game int, p_away int, p_home int, p_from_feed boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_away is null or p_home is null or p_away < 0 or p_home < 0 then
    raise exception 'Enter both scores.';
  end if;

  update games set away_score = p_away, home_score = p_home, status = 'final', scored_by_feed = p_from_feed where id = p_game;
  if not found then raise exception 'Game not found.'; end if;

  update bets b set
    result = s.result,
    net = case s.result when 'win' then b.amount when 'loss' then -b.amount else 0 end
  from (
    select id,
      case
        when sign(edge) > 0 then 'win'
        when sign(edge) < 0 then 'loss'
        else 'push'
      end as result
    from (
      select id,
        case
          when bet_type = 'spread' and pick = 'home' then (p_home - p_away) + line
          when bet_type = 'spread' and pick = 'away' then (p_away - p_home) + line
          when bet_type = 'total'  and pick = 'over'  then (p_home + p_away) - line
          when bet_type = 'total'  and pick = 'under' then line - (p_home + p_away)
        end as edge
      from bets where game_id = p_game and result <> 'void'
    ) e
  ) s
  where b.id = s.id;
end $$;

-- Enter the final score and settle every bet on the game. Safe to run again to fix a score.
create or replace function public.finalize_game(p_game int, p_away int, p_home int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  perform public._settle_game(p_game, p_away, p_home, false);
end $$;

-- Undo a final score (back to locked, bets back to pending). The feed won't score this game again.
create or replace function public.reopen_game(p_game int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  update games set status = 'locked', away_score = null, home_score = null, auto_score = false, scored_by_feed = false where id = p_game;
  update bets set result = 'pending', net = 0 where game_id = p_game and result <> 'void';
end $$;

-- Keeps track of how long the feed has shown the same final score.
create or replace function public.track_final_since() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.state <> 'post' then
    new.final_since := null;
  elsif tg_op = 'UPDATE' and old.state = 'post' and old.final_since is not null
        and old.away_score = new.away_score and old.home_score = new.home_score then
    new.final_since := old.final_since;
  else
    new.final_since := now();
  end if;
  return new;
end $$;

drop trigger if exists track_final_since on public.live_scores;
create trigger track_final_since before insert or update on public.live_scores
  for each row execute function public.track_final_since();

-- Scores every game whose final the feed has shown, unchanged, for long enough. Called by the
-- live-scores function. Returns the games it scored.
create or replace function public.auto_finalize_from_feed(p_wait interval default interval '10 minutes')
returns setof int
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select g.id, s.away_score, s.home_score
    from games g join live_scores s on s.game_id = g.id
    where g.status in ('open', 'locked') and g.auto_score and g.kickoff <= now()
      and s.state = 'post' and s.final_since is not null and s.final_since <= now() - p_wait
    for update of g
  loop
    perform public._settle_game(r.id, r.away_score, r.home_score, true);
    return next r.id;
  end loop;
end $$;

revoke execute on function public._settle_game(int, int, int, boolean) from authenticated, anon, public;
revoke execute on function public.track_final_since() from authenticated, anon, public;
revoke execute on function public.auto_finalize_from_feed(interval) from authenticated, anon, public;
grant execute on function public.auto_finalize_from_feed(interval) to service_role;

-- The live-scores function reads games with the service key (found by the 2026-12-14 load test).
grant select on public.games to service_role;

-- Pay banner: when true, unpaid players can't close the "pay Kevin" banner (otherwise its X hides it for 8 hours).
alter table public.pool_settings add column if not exists pay_nag_locked boolean not null default false;

-- ============================================================
-- Chet the cashier (2026-12-16): on/off, heat dial, per-player cap, AI greetings
-- ============================================================
alter table public.pool_settings add column if not exists chet_on boolean not null default true;
alter table public.pool_settings add column if not exists chet_heat text not null default 'salty' check (chet_heat in ('mild','salty','savage'));
alter table public.players add column if not exists chet_heat text check (chet_heat is null or chet_heat in ('mild','salty'));
create or replace function public.guard_chet_heat() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.chet_heat is distinct from old.chet_heat
     and not coalesce((select is_admin from players where id = auth.uid()), false) then
    raise exception 'Only a commissioner can change how hard Chet goes on a player.';
  end if;
  return new;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'guard_chet_heat') then
    create trigger guard_chet_heat before update of chet_heat on public.players for each row execute function public.guard_chet_heat();
  end if;
end $$;
create table if not exists public.chet_greetings (
  player_id uuid primary key references public.players(id) on delete cascade,
  line text not null,
  heat text not null,
  created_at timestamptz not null default now()
);
alter table public.chet_greetings enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'chet_greetings' and policyname = 'players read greetings') then
    create policy "players read greetings" on public.chet_greetings for select to authenticated
      using (exists (select 1 from public.players p where p.id = auth.uid()));
  end if;
end $$;
grant select on public.chet_greetings to authenticated;
grant all on public.chet_greetings to service_role;
-- The live-summary function reads Chet settings and players with the service role.
grant select on public.players, public.pool_settings to service_role;

-- ============================================================
-- Push alerts (2026-12-17)
--
-- Players turn on alerts per device in the app. The database queues four kinds of alert:
--   lines    a game is released (draft -> open). Games released within a minute of each other go out as one alert.
--   closing  betting on a game closes in 30 minutes (pg_cron job push-tick, every minute).
--   settled  a game is final and its bets are settled: the score plus the player's own result.
--   final    the last game of the last round is settled: final standings.
-- plus 'test', the "Send me a test" button.
--
-- Sealed rule: no alert ever names anyone's bets on a game that hasn't kicked off. Closing alerts
-- only talk about the reader's own bets; settled alerts go out after the game is final.
--
-- push-tick (every minute) queues closing alerts and, when anything is ready, calls the send-push
-- edge function through pg_net. send-push claims the ready alerts (push_claim), sends them with the
-- VAPID key kept in Vault (push_vapid), and reports dead subscriptions (push_report).
-- Bots (is_bot) and disqualified players never get alerts.
-- ============================================================

do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net not available here (local test)'; end $$;

-- One row per device that turned alerts on.
create table if not exists public.push_subscriptions (
  id         bigserial primary key,
  player_id  uuid not null references public.players on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok    timestamptz
);
create index if not exists push_subscriptions_player on public.push_subscriptions (player_id);
alter table public.push_subscriptions enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'push_subscriptions' and policyname = 'own devices') then
    create policy "own devices" on public.push_subscriptions for select to authenticated using (player_id = auth.uid());
  end if;
end $$;

-- Which alerts a player wants (no row = all on).
create table if not exists public.push_prefs (
  player_id uuid primary key references public.players on delete cascade,
  lines     boolean not null default true,
  closing   boolean not null default true,
  settled   boolean not null default true,
  final     boolean not null default true
);
alter table public.push_prefs enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'push_prefs' and policyname = 'own prefs read') then
    create policy "own prefs read" on public.push_prefs for select to authenticated using (player_id = auth.uid());
    create policy "own prefs add" on public.push_prefs for insert to authenticated with check (player_id = auth.uid());
    create policy "own prefs change" on public.push_prefs for update to authenticated using (player_id = auth.uid()) with check (player_id = auth.uid());
  end if;
end $$;
grant select on public.push_subscriptions to authenticated;
grant select, insert, update on public.push_prefs to authenticated;

-- The queue. Server only (no policies).
create table if not exists public.push_events (
  id         bigserial primary key,
  kind       text not null check (kind in ('lines', 'closing', 'settled', 'final', 'test')),
  game_id    int references public.games on delete cascade,
  player_id  uuid references public.players on delete cascade, -- 'test' only
  dedupe     text not null unique,
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create index if not exists push_events_unsent on public.push_events (created_at) where sent_at is null;
alter table public.push_events enable row level security;

-- ---------------------------------------------------------------------------
-- Device sign-up (the app calls these)
-- ---------------------------------------------------------------------------
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_player() then raise exception 'Only pool players can turn on alerts.'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'That device sign-up looks wrong.';
  end if;
  -- The same phone can change hands (sign out, sign in as someone else): the device follows whoever signed it up last.
  insert into push_subscriptions (player_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh,
    auth = excluded.auth, user_agent = excluded.user_agent;
end $$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and player_id = auth.uid();
$$;

-- "Send me a test": at most one every 20 seconds per player.
create or replace function public.send_test_push()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from push_subscriptions where player_id = auth.uid()) then
    raise exception 'Turn on alerts on this phone first.';
  end if;
  if exists (select 1 from push_events where kind = 'test' and player_id = auth.uid() and created_at > now() - interval '20 seconds') then
    raise exception 'Give it a few seconds.';
  end if;
  insert into push_events (kind, player_id, dedupe) values ('test', auth.uid(), 'test:' || auth.uid() || ':' || clock_timestamp());
end $$;

revoke all on function public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text), public.send_test_push() from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text), public.send_test_push() to authenticated;

-- ---------------------------------------------------------------------------
-- Queueing
-- ---------------------------------------------------------------------------
create or replace function public.push_on_game() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'open' and (tg_op = 'INSERT' or old.status = 'draft') and new.kickoff > now() then
    insert into push_events (kind, game_id, dedupe) values ('lines', new.id, 'lines:' || new.id) on conflict do nothing;
  end if;
  if new.status = 'final' and (tg_op = 'INSERT' or old.status <> 'final') then
    insert into push_events (kind, game_id, dedupe) values ('settled', new.id, 'settled:' || new.id) on conflict do nothing;
    -- Last game of the last round: the pool is over.
    if (select r.sort_order from rounds r where r.id = new.round_id) = (select max(sort_order) from rounds)
       and not exists (select 1 from games g where g.round_id = new.round_id and g.id <> new.id and g.status <> 'final') then
      insert into push_events (kind, dedupe) values ('final', 'final:pool') on conflict do nothing;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.push_on_game() from public, anon, authenticated;
drop trigger if exists push_on_game on public.games;
create trigger push_on_game after insert or update of status on public.games
  for each row execute function public.push_on_game();

-- Alerts that may go out now. Lines wait until a minute has passed since the last release, so a
-- commissioner releasing a whole round one game at a time sends one alert. Settled waits a minute
-- too, in case a typed score gets fixed right away.
create or replace function public.push_ready() returns setof public.push_events
language sql stable security definer set search_path = public as $$
  select e.* from push_events e
   where e.sent_at is null
     and e.created_at > now() - interval '6 hours' -- never send stale news
     and case e.kind
           when 'lines' then not exists (select 1 from push_events x where x.kind = 'lines' and x.sent_at is null and x.created_at > now() - interval '1 minute')
           when 'settled' then e.created_at <= now() - interval '1 minute'
           else true
         end;
$$;

-- Every minute (pg_cron job push-tick).
create or replace function public.push_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  -- Betting closes in 30 minutes. The 20-minute floor stops a late alert if the job was down; a game
  -- released in the last 10 minutes skips it (its lines alert already gave the kickoff time).
  insert into push_events (kind, game_id, dedupe)
  select 'closing', g.id, 'closing:' || g.id from games g
   where g.status = 'open' and g.kickoff > now() + interval '20 minutes' and g.kickoff <= now() + interval '30 minutes'
     and not exists (select 1 from push_events l where l.dedupe = 'lines:' || g.id and l.created_at > now() - interval '10 minutes')
  on conflict do nothing;

  -- Old news never goes out.
  update push_events set sent_at = now() where sent_at is null and created_at <= now() - interval '6 hours';

  if exists (select 1 from public.push_ready()) then
    perform net.http_post(
      url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/send-push',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 20000);
  end if;
end $$;
revoke all on function public.push_tick(), public.push_ready() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Text helpers
-- ---------------------------------------------------------------------------
create or replace function public.push_money(p numeric) returns text language sql immutable as $$
  select case when p < 0 then '-$' else '$' end || rtrim(rtrim(to_char(abs(p), 'FM999999990.00'), '0'), '.')
$$;
create or replace function public.push_num(p numeric) returns text language sql immutable as $$
  select rtrim(rtrim(to_char(p, 'FM999990.0'), '0'), '.')
$$;
create or replace function public.push_when(t timestamptz) returns text language sql stable as $$
  select to_char(t at time zone 'America/New_York', 'Dy FMHH12:MI AM') || ' ET'
$$;
-- "Eagles -3.5 · O/U 47.5"
create or replace function public.push_lines(g public.games) returns text language sql stable as $$
  select concat_ws(' · ',
    case when g.spread is null then null
         when g.spread = 0 then 'Pick''em'
         when g.spread < 0 then g.home_team || ' -' || public.push_num(-g.spread)
         else g.away_team || ' -' || public.push_num(g.spread) end,
    case when g.total is null then null else 'O/U ' || public.push_num(g.total) end)
$$;
-- A bet as the app shows it: "Eagles -3.5", "Over 47.5".
create or replace function public.push_bet_label(b public.bets, g public.games) returns text language sql stable as $$
  select case b.pick
    when 'home' then g.home_team || ' ' || case when b.line > 0 then '+' else '' end || public.push_num(b.line)
    when 'away' then g.away_team || ' ' || case when b.line > 0 then '+' else '' end || public.push_num(b.line)
    when 'over' then 'Over ' || public.push_num(b.line)
    else 'Under ' || public.push_num(b.line) end
$$;

-- ---------------------------------------------------------------------------
-- Claiming: called by send-push with the service key. Marks the ready alerts sent and returns one
-- row per device to send to.
-- ---------------------------------------------------------------------------
create or replace function public.push_claim()
returns table (endpoint text, p256dh text, auth text, payload jsonb)
language plpgsql security definer set search_path = public as $$
declare
  ev_ids bigint[];
  e record; g games; p record; grp record;
  n int; body text; title text; mins int; chet boolean;
  r_min numeric; r_tot numeric; r_allin boolean; mine numeric; net numeric; parts text;
begin
  select array_agg(id) into ev_ids from (select id from push_events where id in (select id from public.push_ready()) for update skip locked) s;
  if ev_ids is null then return; end if;
  update push_events set sent_at = now() where id = any(ev_ids);
  chet := coalesce((select chet_on from pool_settings limit 1), true);

  create temp table if not exists push_msgs (player_id uuid, kind text, title text, body text, url text, tag text) on commit drop;
  delete from push_msgs where true; -- (PostgREST refuses a DELETE with no WHERE)

  -- People who get alerts: humans still in the pool. "Live" = not out of money.
  create temp table if not exists push_who on commit drop as
    select pl.id, public.settled_bankroll(pl.id) as bank,
      coalesce((select sum(b.amount) from bets b where b.player_id = pl.id and b.result = 'pending'), 0) as pending
      from players pl where false;
  delete from push_who where true;
  insert into push_who
    select pl.id, public.settled_bankroll(pl.id),
      coalesce((select sum(b.amount) from bets b where b.player_id = pl.id and b.result = 'pending'), 0)
      from players pl
     where not coalesce(pl.is_bot, false) and not pl.disqualified
       and exists (select 1 from push_subscriptions s where s.player_id = pl.id);

  -- Lines are up (one alert for everything released together).
  select count(*) into n from push_events where id = any(ev_ids) and kind = 'lines';
  if n = 1 then
    select gg.* into g from games gg join push_events e2 on e2.game_id = gg.id where e2.id = any(ev_ids) and e2.kind = 'lines';
    insert into push_msgs select w.id, 'lines', 'Line''s up: ' || g.away_team || ' at ' || g.home_team,
      concat_ws('. ', public.push_lines(g), 'Kickoff ' || public.push_when(g.kickoff)) || '. Get your bet in before then.',
      '/#/bet', 'lines'
      from push_who w where w.bank > 0 or w.pending > 0;
  elsif n > 1 then
    select string_agg(gg.away_team || ' at ' || gg.home_team || ' (' || public.push_lines(gg) || ')', '; ' order by gg.kickoff, gg.id)
      into body
      from games gg join push_events e2 on e2.game_id = gg.id where e2.id = any(ev_ids) and e2.kind = 'lines';
    select 'Lines are up: ' || n || ' games' into title;
    insert into push_msgs select w.id, 'lines', title, body, '/#/bet', 'lines'
      from push_who w where w.bank > 0 or w.pending > 0;
  end if;

  -- Betting closes soon: one alert per kickoff time, about the reader's own bets only.
  for grp in
    select gg.kickoff, gg.round_id, array_agg(gg.id order by gg.id) as ids,
           string_agg(gg.away_team || ' at ' || gg.home_team, ', ' order by gg.id) as names
      from games gg join push_events e2 on e2.game_id = gg.id
     where e2.id = any(ev_ids) and e2.kind = 'closing' and gg.status = 'open' and gg.kickoff > now()
     group by gg.kickoff, gg.round_id
  loop
    mins := greatest(1, round(extract(epoch from grp.kickoff - now()) / 60));
    select min_bet into r_min from rounds where id = grp.round_id;
    for p in select * from push_who w where w.bank - w.pending > 0 loop
      select coalesce(sum(b.amount), 0), coalesce(bool_or(b.all_in), false) into r_tot, r_allin
        from bets b join games gg on gg.id = b.game_id
       where b.player_id = p.id and gg.round_id = grp.round_id and b.result <> 'void';
      select coalesce(sum(b.amount), 0) into mine from bets b where b.player_id = p.id and b.game_id = any(grp.ids) and b.result <> 'void';
      body := grp.names || ' kicks off at ' || to_char(grp.kickoff at time zone 'America/New_York', 'FMHH12:MI AM') || ' ET. '
        || case
             when r_tot = 0 then 'No bets from you this round yet. The minimum is ' || public.push_money(r_min) || '.'
             when r_tot < r_min and not r_allin then 'You''re ' || public.push_money(r_min - r_tot) || ' short of the ' || public.push_money(r_min) || ' round minimum.'
             when mine = 0 then 'No bet from you on this one yet.'
             else 'You''ve got ' || public.push_money(mine) || ' riding on it.'
           end;
      insert into push_msgs values (p.id, 'closing', 'Betting closes in ' || mins || ' min', body, '/#/bet', 'closing:' || grp.kickoff);
    end loop;
  end loop;

  -- Bets settled: the final score and the reader's own result.
  for e in select * from push_events where id = any(ev_ids) and kind = 'settled' loop
    select * into g from games where id = e.game_id;
    continue when g.status <> 'final';
    title := 'Final: ' || g.away_team || ' ' || g.away_score || ', ' || g.home_team || ' ' || g.home_score;
    for p in select * from push_who loop
      select string_agg(
               case b.result when 'win' then 'won ' || public.push_money(b.amount) || ' on '
                             when 'loss' then 'lost ' || public.push_money(b.amount) || ' on '
                             when 'push' then 'push on ' else 'void: ' end || public.push_bet_label(b, g), ', ' order by b.id),
             sum(b.net)
        into parts, net
        from bets b where b.player_id = p.id and b.game_id = g.id and b.result <> 'void';
      if parts is null then
        body := 'No bet from you. Bankroll ' || public.push_money(p.bank) || '.';
      else
        body := upper(left(parts, 1)) || substr(parts, 2) || '. '
          || case when net <> 0 then 'Net ' || case when net > 0 then '+' else '' end || public.push_money(net) || ' · ' else '' end
          || 'Bankroll ' || public.push_money(p.bank) || '.'
          || case when not chet then ''
                  when p.bank <= 0 then ' Chet''s already sweeping your chair.'
                  when net > 0 then ' Chet''s counting out your cash.'
                  when net < 0 then ' Chet thanks you for the donation.'
                  else ' Chet slides your money back.' end;
      end if;
      insert into push_msgs values (p.id, 'settled', title, body, '/#/mine', 'settled:' || g.id);
    end loop;
  end loop;

  -- The pool is over: final standings (humans only).
  if exists (select 1 from push_events where id = any(ev_ids) and kind = 'final') then
    create temp table if not exists push_final on commit drop as
      select s.player_id, s.display_name, s.bankroll, 0::bigint as place from public.get_standings() s where false;
    delete from push_final where true;
    insert into push_final
      select s.player_id, s.display_name, s.bankroll, rank() over (order by s.rank)
        from public.get_standings() s join players pl on pl.id = s.player_id
       where not coalesce(pl.is_bot, false) and s.rank is not null;
    select string_agg(f.place || '. ' || f.display_name || ' ' || public.push_money(f.bankroll), ' · ' order by f.place, f.display_name)
      into body from push_final f where f.place <= 3;
    insert into push_msgs
      select w.id, 'final', 'Final standings are in',
        coalesce(body, '') || coalesce('. You finished ' || (select case when (select count(*) from push_final f2 where f2.place = f.place) > 1 then 'tied for ' else '' end)
          || f.place || case when f.place % 100 in (11, 12, 13) then 'th' when f.place % 10 = 1 then 'st' when f.place % 10 = 2 then 'nd' when f.place % 10 = 3 then 'rd' else 'th' end
          || ' with ' || public.push_money(f.bankroll) || '.', ''),
        '/#/standings', 'final'
        from push_who w left join push_final f on f.player_id = w.id;
  end if;

  -- Test alerts.
  insert into push_msgs
    select e2.player_id, 'test', 'Alerts are on',
      'You''ll hear from Chet when lines go up, 30 minutes before betting closes, and when bets settle.', '/#/standings', 'test'
      from push_events e2 where e2.id = any(ev_ids) and e2.kind = 'test';

  return query
    select s.endpoint, s.p256dh, s.auth,
           jsonb_build_object('title', m.title, 'body', m.body, 'url', m.url, 'tag', m.tag)
      from push_msgs m
      join push_subscriptions s on s.player_id = m.player_id
      left join push_prefs pf on pf.player_id = m.player_id
     where m.kind = 'test'
        or case m.kind when 'lines' then coalesce(pf.lines, true)
                       when 'closing' then coalesce(pf.closing, true)
                       when 'settled' then coalesce(pf.settled, true)
                       when 'final' then coalesce(pf.final, true) else false end;
end $$;

-- After sending: forget devices the push service says are gone, note the ones that worked.
create or replace function public.push_report(p_gone text[], p_ok text[])
returns void language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = any(coalesce(p_gone, '{}'));
  update push_subscriptions set last_ok = now() where endpoint = any(coalesce(p_ok, '{}'));
$$;

-- The VAPID private key lives in Vault (secret 'push_vapid_private'), readable only by the sender.
create or replace function public.push_vapid() returns text
language plpgsql security definer set search_path = public as $$
begin
  return (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_private' limit 1);
end $$;

revoke all on function public.push_claim(), public.push_report(text[], text[]), public.push_vapid() from public, anon, authenticated;
grant execute on function public.push_claim(), public.push_report(text[], text[]), public.push_vapid() to service_role;

-- Every minute.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('push-tick') where exists (select 1 from cron.job where jobname = 'push-tick');
    perform cron.schedule('push-tick', '* * * * *', 'select public.push_tick()');
  end if;
end $$;

-- ===== Table Talk chat board (2026-12-17) =====
-- ---------------------------------------------------------------------------
-- Table Talk: the in-app chat board (2026-12-17).
-- Everyone in the pool can read and post. Chet the cashier answers @Chet (and replies to his own
-- messages), and in "Sometimes"/"Chatty" mode chimes in on his own now and then and after finals.
-- Commissioners can delete any message, mute a player, clear the board and turn it off.
-- Chet's replies are written by the chet-chat edge function, which pg_net calls for each message
-- marked chet_state = 'wait'. The function sees only bets on games that have kicked off.
-- ---------------------------------------------------------------------------
alter table public.pool_settings add column if not exists chat_on boolean not null default true;
alter table public.pool_settings add column if not exists chat_chet text not null default 'sometimes';
do $$ begin
  alter table public.pool_settings add constraint pool_settings_chat_chet check (chat_chet in ('off', 'called', 'sometimes', 'chatty'));
exception when duplicate_object then null; end $$;
-- Muted until this time ('infinity' = until a commissioner unmutes). Only commissioners can write players.
alter table public.players add column if not exists chat_muted_until timestamptz;

create table if not exists public.chat_messages (
  id            bigserial primary key,
  kind          text not null default 'player' check (kind in ('player', 'chet', 'system')),
  player_id     uuid references public.players on delete cascade, -- null for Chet and system lines
  body          text not null default '' check (length(body) <= 1000),
  reply_to      bigint references public.chat_messages on delete set null,
  game_id       int references public.games on delete cascade,  -- system lines (finals)
  mentions      uuid[] not null default '{}',
  calls_chet    boolean not null default false,
  chet_state    text check (chet_state in ('wait', 'working', 'done', 'skip')),
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  deleted_by    uuid references public.players on delete set null
);
create index if not exists chat_messages_recent on public.chat_messages (id desc);
create index if not exists chat_messages_player on public.chat_messages (player_id, created_at);
create unique index if not exists chat_messages_final on public.chat_messages (game_id) where kind = 'system';

-- What was removed, so commissioners can look back (players never see this).
create table if not exists public.chat_removed (
  message_id  bigint primary key references public.chat_messages on delete cascade,
  body        text not null,
  removed_by  uuid references public.players on delete set null,
  removed_at  timestamptz not null default now()
);

create table if not exists public.chat_reactions (
  message_id  bigint not null references public.chat_messages on delete cascade,
  player_id   uuid not null references public.players on delete cascade default auth.uid(),
  emoji       text not null check (emoji in ('👍', '😂', '🔥', '💀', '🎯', '🤡')),
  created_at  timestamptz not null default now(),
  primary key (message_id, player_id, emoji)
);

alter table public.chat_messages enable row level security;
alter table public.chat_removed enable row level security;
alter table public.chat_reactions enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'chat_messages' and policyname = 'players read chat') then
    create policy "players read chat" on public.chat_messages for select to authenticated using (public.is_player());
    create policy "commissioners read removed" on public.chat_removed for select to authenticated using (public.is_admin());
    create policy "players read reactions" on public.chat_reactions for select to authenticated using (public.is_player());
    create policy "react as yourself" on public.chat_reactions for insert to authenticated
      with check (player_id = auth.uid() and public.is_player()
                  and exists (select 1 from chat_messages m where m.id = message_id and m.deleted_at is null));
    create policy "unreact as yourself" on public.chat_reactions for delete to authenticated using (player_id = auth.uid());
  end if;
end $$;
-- Messages are written only through post_chat / delete_chat (no direct insert or update).
revoke all on public.chat_messages, public.chat_removed, public.chat_reactions from anon, authenticated;
grant select on public.chat_messages, public.chat_removed to authenticated;
grant select, insert, delete on public.chat_reactions to authenticated;
grant all on public.chat_messages, public.chat_removed, public.chat_reactions to service_role;
grant usage on sequence public.chat_messages_id_seq to service_role;

-- Should Chet maybe say something about this message? Called = always; otherwise a dice roll after a quiet spell.
create or replace function public.chat_chet_wants(p_called boolean, p_kind text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare s pool_settings; last_chet timestamptz;
begin
  select * into s from pool_settings limit 1;
  if not coalesce(s.chet_on, true) or not s.chat_on or s.chat_chet = 'off' then return false; end if;
  if p_called then return true; end if;
  if s.chat_chet = 'called' then return false; end if;
  select max(created_at) into last_chet from chat_messages where kind = 'chet' and deleted_at is null;
  if p_kind = 'system' then -- a final: Chet usually has something to say
    return true; -- Ty 2026-12-20: every final gets a Chet line, even back-to-back (no cooldown)
  end if;
  if s.chat_chet = 'chatty' then
    return (last_chet is null or last_chet < now() - interval '6 minutes') and random() < 0.4;
  end if;
  return (last_chet is null or last_chet < now() - interval '20 minutes') and random() < 0.2;
end $$;
revoke all on function public.chat_chet_wants(boolean, text) from public, anon, authenticated;

create or replace function public.post_chat(p_body text, p_reply_to bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me players; s pool_settings; b text := btrim(coalesce(p_body, '')); parent chat_messages;
        ids uuid[]; called boolean; new_id bigint;
begin
  select * into me from players where id = auth.uid();
  if me.id is null or coalesce(me.is_bot, false) then raise exception 'Only players in the pool can post.'; end if;
  select * into s from pool_settings limit 1;
  if not s.chat_on then raise exception 'Table Talk is closed right now.'; end if;
  if me.chat_muted_until is not null and me.chat_muted_until > now() then
    raise exception 'A commissioner muted you in Table Talk%.',
      case when me.chat_muted_until = 'infinity' then '' else ' until ' || to_char(me.chat_muted_until at time zone 'America/New_York', 'FMDay FMHH12:MI AM') || ' ET' end;
  end if;
  if b = '' then raise exception 'Type something first.'; end if;
  if length(b) > 500 then raise exception 'Keep it under 500 characters.'; end if;
  if (select count(*) from chat_messages where player_id = me.id and created_at > now() - interval '20 seconds') >= 5 then
    raise exception 'Easy. Give it a few seconds.';
  end if;
  if p_reply_to is not null then
    select * into parent from chat_messages where id = p_reply_to and deleted_at is null;
    if parent.id is null then raise exception 'That message is gone.'; end if;
  end if;
  -- @Name for anyone in the pool (longest names first, so "@David A." beats "@David").
  select coalesce(array_agg(p.id), '{}') into ids from players p
   where p.id <> me.id and not coalesce(p.is_bot, false)
     and position(lower('@' || p.display_name) in lower(b)) > 0;
  if parent.kind = 'player' and parent.player_id <> me.id and not parent.player_id = any(ids) then
    ids := ids || parent.player_id;
  end if;
  called := b ~* '(^|[^a-z0-9])@chet([^a-z0-9]|$)' or coalesce(parent.kind = 'chet', false);
  insert into chat_messages (kind, player_id, body, reply_to, mentions, calls_chet, chet_state)
  values ('player', me.id, b, p_reply_to, ids, called,
          case when public.chat_chet_wants(called, 'player') then 'wait' end)
  returning id into new_id;
  -- Phone alerts for the people named or replied to.
  insert into push_events (kind, player_id, chat_id, dedupe)
  select 'mention', x, new_id, 'mention:' || new_id || ':' || x from unnest(ids) x
  on conflict do nothing;
  return new_id;
end $$;

-- Your own message, or anyone's if you're a commissioner. Kept (blank) so everyone's screen drops it.
create or replace function public.delete_chat(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m chat_messages;
begin
  select * into m from chat_messages where id = p_id;
  if m.id is null or m.deleted_at is not null then return; end if;
  if not (public.is_admin() or (m.player_id = auth.uid() and m.kind = 'player')) then
    raise exception 'Only a commissioner can delete someone else''s message.';
  end if;
  insert into chat_removed (message_id, body, removed_by) values (m.id, m.body, auth.uid()) on conflict do nothing;
  update chat_messages set body = '', deleted_at = now(), deleted_by = auth.uid(),
         chet_state = case when chet_state in ('wait', 'working') then 'skip' else chet_state end
   where id = m.id;
  delete from chat_reactions where message_id = m.id;
end $$;

create or replace function public.clear_chat() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Only a commissioner can clear the board.'; end if;
  insert into chat_removed (message_id, body, removed_by)
    select id, body, auth.uid() from chat_messages where deleted_at is null on conflict do nothing;
  update chat_messages set body = '', deleted_at = now(), deleted_by = auth.uid(),
         chet_state = case when chet_state in ('wait', 'working') then 'skip' else chet_state end
   where deleted_at is null;
  get diagnostics n = row_count;
  delete from chat_reactions where true;
  return n;
end $$;

-- p_until null = unmute; 'infinity' = until unmuted.
create or replace function public.set_chat_mute(p_player uuid, p_until timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only a commissioner can mute someone.'; end if;
  if p_player = auth.uid() then raise exception 'You can''t mute yourself.'; end if;
  update players set chat_muted_until = case when p_until is null or p_until <= now() then null else p_until end where id = p_player;
end $$;

revoke all on function public.post_chat(text, bigint), public.delete_chat(bigint), public.clear_chat(), public.set_chat_mute(uuid, timestamptz) from public, anon;
grant execute on function public.post_chat(text, bigint), public.delete_chat(bigint), public.clear_chat(), public.set_chat_mute(uuid, timestamptz) to authenticated;

-- A final drops a line in the chat (and gives Chet his cue).
create or replace function public.chat_on_final() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'final' and (tg_op = 'INSERT' or old.status <> 'final') and new.away_score is not null then
    insert into chat_messages (kind, body, game_id, chet_state)
    values ('system', 'FINAL · ' || new.away_team || ' ' || new.away_score || ', ' || new.home_team || ' ' || new.home_score,
            new.id, case when public.chat_chet_wants(false, 'system') then 'wait' end)
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.chat_on_final() from public, anon, authenticated;
drop trigger if exists chat_on_final on public.games;
create trigger chat_on_final after insert or update of status on public.games
  for each row execute function public.chat_on_final();

-- Wake Chet (the edge function only acts on messages still marked 'wait').
create or replace function public.chat_wake_chet() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.chet_state = 'wait' then
    perform net.http_post(
      url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/chet-chat',
      body := jsonb_build_object('id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 30000);
  end if;
  return new;
end $$;
revoke all on function public.chat_wake_chet() from public, anon, authenticated;
drop trigger if exists chat_wake_chet on public.chat_messages;
create trigger chat_wake_chet after insert on public.chat_messages
  for each row execute function public.chat_wake_chet();

-- The edge function claims a waiting message (once) and later posts Chet's line.
create or replace function public.chat_chet_claim(p_id bigint) returns setof public.chat_messages
language sql security definer set search_path = public as $$
  update chat_messages set chet_state = 'working'
   where id = p_id and chet_state = 'wait' and deleted_at is null and created_at > now() - interval '10 minutes'
  returning *;
$$;
create or replace function public.chat_chet_post(p_id bigint, p_body text) returns bigint
language plpgsql security definer set search_path = public as $$
declare m chat_messages; new_id bigint;
begin
  select * into m from chat_messages where id = p_id;
  if p_body is null or btrim(p_body) = '' or m.deleted_at is not null then
    update chat_messages set chet_state = 'skip' where id = p_id;
    return null;
  end if;
  update chat_messages set chet_state = 'done' where id = p_id;
  insert into chat_messages (kind, body, reply_to) values ('chet', left(btrim(p_body), 600), case when m.calls_chet then p_id end)
  returning id into new_id;
  -- "Chet answered you" on the asker's phone.
  if m.calls_chet and m.player_id is not null then
    insert into push_events (kind, player_id, chat_id, dedupe) values ('mention', m.player_id, new_id, 'mention:' || new_id || ':' || m.player_id)
    on conflict do nothing;
  end if;
  return new_id;
end $$;
revoke all on function public.chat_chet_claim(bigint), public.chat_chet_post(bigint, text) from public, anon, authenticated;
grant execute on function public.chat_chet_claim(bigint), public.chat_chet_post(bigint, text) to service_role;

-- Live updates in the app.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'chat_messages') then
      alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'chat_reactions') then
      alter publication supabase_realtime add table public.chat_reactions;
    end if;
  end if;
end $$;
-- Reaction removals need the whole old row to reach the app.
alter table public.chat_reactions replica identity full;

-- ---------------------------------------------------------------------------
-- Phone alerts: "@ mentions" (someone names you, replies to you, or Chet answers you).
-- ---------------------------------------------------------------------------
alter table public.push_prefs add column if not exists mentions boolean not null default true;
alter table public.push_events add column if not exists chat_id bigint references public.chat_messages on delete cascade;
alter table public.push_events drop constraint if exists push_events_kind_check;
alter table public.push_events add constraint push_events_kind_check check (kind in ('lines', 'closing', 'settled', 'final', 'test', 'mention'));

-- What the chet-chat edge function (service role) reads.
grant select on public.games, public.bets, public.rounds, public.players, public.pool_settings, public.live_scores to service_role;
grant execute on function public.get_standings() to service_role;

-- Roast notes (Ty, 2026-12-17): things commissioners tell Chet about a player ("lives in North Carolina, loves golf")
-- that he can use to rib them in Table Talk. Only commissioners (and the chet-chat function) can see them.
create table if not exists public.chet_notes (
  id          bigserial primary key,
  player_id   uuid not null references public.players on delete cascade,
  note        text not null check (length(btrim(note)) between 1 and 300),
  created_by  uuid references public.players on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists chet_notes_player on public.chet_notes (player_id);
alter table public.chet_notes enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'chet_notes' and policyname = 'commissioners manage notes') then
    create policy "commissioners manage notes" on public.chet_notes for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  end if;
end $$;
revoke all on public.chet_notes from anon, authenticated;
grant select, insert, update, delete on public.chet_notes to authenticated;
grant usage on sequence public.chet_notes_id_seq to authenticated;
grant select on public.chet_notes to service_role;

-- Chet's welcome lines go up in Table Talk (Ty, 2026-12-17) instead of the check-in desk on the Standings slip.
-- live-summary (mode 'greet') still writes chet_greetings; each new one is posted as a Chet message.
alter table public.chat_messages add column if not exists welcome_for uuid references public.players on delete cascade;
create unique index if not exists chat_messages_welcome on public.chat_messages (welcome_for) where welcome_for is not null;
create or replace function public.chat_on_greeting() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from players p where p.id = new.player_id and not coalesce(p.is_bot, false)) and btrim(new.line) <> '' then
    insert into chat_messages (kind, body, welcome_for, mentions) values ('chet', new.line, new.player_id, array[new.player_id])
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.chat_on_greeting() from public, anon, authenticated;
drop trigger if exists chat_on_greeting on public.chet_greetings;
create trigger chat_on_greeting after insert on public.chet_greetings
  for each row execute function public.chat_on_greeting();
-- Players already greeted get their welcome posted once, oldest first.
insert into public.chat_messages (kind, body, welcome_for, mentions, created_at)
select 'chet', g.line, g.player_id, array[g.player_id], g.created_at
  from public.chet_greetings g join public.players p on p.id = g.player_id
 where not coalesce(p.is_bot, false) and btrim(g.line) <> ''
 order by g.created_at
on conflict do nothing;

-- ===== push_claim with @ mention alerts (2026-12-17) =====
-- push_claim with Table Talk mention alerts (same as live, plus the 'mention' block and pref).
create or replace function public.push_claim()
returns table (endpoint text, p256dh text, auth text, payload jsonb)
language plpgsql security definer set search_path = public as $$
declare
  ev_ids bigint[];
  e record; g games; p record; grp record;
  n int; body text; title text; mins int; chet boolean;
  r_min numeric; r_tot numeric; r_allin boolean; mine numeric; net numeric; parts text;
begin
  select array_agg(id) into ev_ids from (select id from push_events where id in (select id from public.push_ready()) for update skip locked) s;
  if ev_ids is null then return; end if;
  update push_events set sent_at = now() where id = any(ev_ids);
  chet := coalesce((select chet_on from pool_settings limit 1), true);

  create temp table if not exists push_msgs (player_id uuid, kind text, title text, body text, url text, tag text) on commit drop;
  delete from push_msgs where true; -- (PostgREST refuses a DELETE with no WHERE)

  -- People who get alerts: humans still in the pool. "Live" = not out of money.
  create temp table if not exists push_who on commit drop as
    select pl.id, public.settled_bankroll(pl.id) as bank,
      coalesce((select sum(b.amount) from bets b where b.player_id = pl.id and b.result = 'pending'), 0) as pending
      from players pl where false;
  delete from push_who where true;
  insert into push_who
    select pl.id, public.settled_bankroll(pl.id),
      coalesce((select sum(b.amount) from bets b where b.player_id = pl.id and b.result = 'pending'), 0)
      from players pl
     where not coalesce(pl.is_bot, false) and not pl.disqualified
       and exists (select 1 from push_subscriptions s where s.player_id = pl.id);

  -- Lines are up (one alert for everything released together).
  select count(*) into n from push_events where id = any(ev_ids) and kind = 'lines';
  if n = 1 then
    select gg.* into g from games gg join push_events e2 on e2.game_id = gg.id where e2.id = any(ev_ids) and e2.kind = 'lines';
    insert into push_msgs select w.id, 'lines', 'Line''s up: ' || g.away_team || ' at ' || g.home_team,
      concat_ws('. ', public.push_lines(g), 'Kickoff ' || public.push_when(g.kickoff)) || '. Get your bet in before then.',
      '/#/bet', 'lines'
      from push_who w where w.bank > 0 or w.pending > 0;
  elsif n > 1 then
    select string_agg(gg.away_team || ' at ' || gg.home_team || ' (' || public.push_lines(gg) || ')', '; ' order by gg.kickoff, gg.id)
      into body
      from games gg join push_events e2 on e2.game_id = gg.id where e2.id = any(ev_ids) and e2.kind = 'lines';
    select 'Lines are up: ' || n || ' games' into title;
    insert into push_msgs select w.id, 'lines', title, body, '/#/bet', 'lines'
      from push_who w where w.bank > 0 or w.pending > 0;
  end if;

  -- Betting closes soon: one alert per kickoff time, about the reader's own bets only.
  for grp in
    select gg.kickoff, gg.round_id, array_agg(gg.id order by gg.id) as ids,
           string_agg(gg.away_team || ' at ' || gg.home_team, ', ' order by gg.id) as names
      from games gg join push_events e2 on e2.game_id = gg.id
     where e2.id = any(ev_ids) and e2.kind = 'closing' and gg.status = 'open' and gg.kickoff > now()
     group by gg.kickoff, gg.round_id
  loop
    mins := greatest(1, round(extract(epoch from grp.kickoff - now()) / 60));
    select min_bet into r_min from rounds where id = grp.round_id;
    for p in select * from push_who w where w.bank - w.pending > 0 loop
      select coalesce(sum(b.amount), 0), coalesce(bool_or(b.all_in), false) into r_tot, r_allin
        from bets b join games gg on gg.id = b.game_id
       where b.player_id = p.id and gg.round_id = grp.round_id and b.result <> 'void';
      select coalesce(sum(b.amount), 0) into mine from bets b where b.player_id = p.id and b.game_id = any(grp.ids) and b.result <> 'void';
      body := grp.names || ' kicks off at ' || to_char(grp.kickoff at time zone 'America/New_York', 'FMHH12:MI AM') || ' ET. '
        || case
             when r_tot = 0 then 'No bets from you this round yet. The minimum is ' || public.push_money(r_min) || '.'
             when r_tot < r_min and not r_allin then 'You''re ' || public.push_money(r_min - r_tot) || ' short of the ' || public.push_money(r_min) || ' round minimum.'
             when mine = 0 then 'No bet from you on this one yet.'
             else 'You''ve got ' || public.push_money(mine) || ' riding on it.'
           end;
      insert into push_msgs values (p.id, 'closing', 'Betting closes in ' || mins || ' min', body, '/#/bet', 'closing:' || grp.kickoff);
    end loop;
  end loop;

  -- Bets settled: the final score and the reader's own result.
  for e in select * from push_events where id = any(ev_ids) and kind = 'settled' loop
    select * into g from games where id = e.game_id;
    continue when g.status <> 'final';
    title := 'Final: ' || g.away_team || ' ' || g.away_score || ', ' || g.home_team || ' ' || g.home_score;
    for p in select * from push_who loop
      select string_agg(
               case b.result when 'win' then 'won ' || public.push_money(b.amount) || ' on '
                             when 'loss' then 'lost ' || public.push_money(b.amount) || ' on '
                             when 'push' then 'push on ' else 'void: ' end || public.push_bet_label(b, g), ', ' order by b.id),
             sum(b.net)
        into parts, net
        from bets b where b.player_id = p.id and b.game_id = g.id and b.result <> 'void';
      if parts is null then
        body := 'No bet from you. Bankroll ' || public.push_money(p.bank) || '.';
      else
        body := upper(left(parts, 1)) || substr(parts, 2) || '. '
          || case when net <> 0 then 'Net ' || case when net > 0 then '+' else '' end || public.push_money(net) || ' · ' else '' end
          || 'Bankroll ' || public.push_money(p.bank) || '.'
          || case when not chet then ''
                  when p.bank <= 0 then ' Chet''s already sweeping your chair.'
                  when net > 0 then ' Chet''s counting out your cash.'
                  when net < 0 then ' Chet thanks you for the donation.'
                  else ' Chet slides your money back.' end;
      end if;
      insert into push_msgs values (p.id, 'settled', title, body, '/#/mine', 'settled:' || g.id);
    end loop;
  end loop;

  -- The pool is over: final standings (humans only).
  if exists (select 1 from push_events where id = any(ev_ids) and kind = 'final') then
    create temp table if not exists push_final on commit drop as
      select s.player_id, s.display_name, s.bankroll, 0::bigint as place from public.get_standings() s where false;
    delete from push_final where true;
    insert into push_final
      select s.player_id, s.display_name, s.bankroll, rank() over (order by s.rank)
        from public.get_standings() s join players pl on pl.id = s.player_id
       where not coalesce(pl.is_bot, false) and s.rank is not null;
    select string_agg(f.place || '. ' || f.display_name || ' ' || public.push_money(f.bankroll), ' · ' order by f.place, f.display_name)
      into body from push_final f where f.place <= 3;
    insert into push_msgs
      select w.id, 'final', 'Final standings are in',
        coalesce(body, '') || coalesce('. You finished ' || (select case when (select count(*) from push_final f2 where f2.place = f.place) > 1 then 'tied for ' else '' end)
          || f.place || case when f.place % 100 in (11, 12, 13) then 'th' when f.place % 10 = 1 then 'st' when f.place % 10 = 2 then 'nd' when f.place % 10 = 3 then 'rd' else 'th' end
          || ' with ' || public.push_money(f.bankroll) || '.', ''),
        '/#/standings', 'final'
        from push_who w left join push_final f on f.player_id = w.id;
  end if;

  -- Test alerts.
  -- Table Talk: someone named you, replied to you, or Chet answered you.
  for e in select * from push_events where id = any(ev_ids) and kind = 'mention' loop
    insert into push_msgs
      select e.player_id, 'mention',
             case when m.kind = 'chet' then 'Chet answered you'
                  else coalesce((select display_name from players where id = m.player_id), 'Someone') || ' in Table Talk' end,
             case when length(m.body) > 140 then left(m.body, 137) || '…' else m.body end,
             '/#/chat', 'chat'
        from chat_messages m
       where m.id = e.chat_id and m.deleted_at is null and m.player_id is distinct from e.player_id
         and exists (select 1 from players pl where pl.id = e.player_id and not coalesce(pl.is_bot, false));
  end loop;

  insert into push_msgs
    select e2.player_id, 'test', 'Alerts are on',
      'You''ll hear from Chet when lines go up, 30 minutes before betting closes, and when bets settle.', '/#/standings', 'test'
      from push_events e2 where e2.id = any(ev_ids) and e2.kind = 'test';

  return query
    select s.endpoint, s.p256dh, s.auth,
           jsonb_build_object('title', m.title, 'body', m.body, 'url', m.url, 'tag', m.tag)
      from push_msgs m
      join push_subscriptions s on s.player_id = m.player_id
      left join push_prefs pf on pf.player_id = m.player_id
     where m.kind = 'test'
        or case m.kind when 'lines' then coalesce(pf.lines, true)
                       when 'closing' then coalesce(pf.closing, true)
                       when 'settled' then coalesce(pf.settled, true)
                       when 'final' then coalesce(pf.final, true)
                       when 'mention' then coalesce(pf.mentions, true) else false end;
end $$;
revoke all on function public.push_claim() from public, anon, authenticated;
grant execute on function public.push_claim() to service_role;

-- Chet "No filter" heat level (Ty 2026-12-17): pool dial gets 'nofilter'; per-player cap can now be 'savage' (keeps swearing off someone).
alter table public.pool_settings drop constraint if exists pool_settings_chet_heat_check;
alter table public.pool_settings add constraint pool_settings_chet_heat_check check (chet_heat in ('mild','salty','savage','nofilter'));
alter table public.players drop constraint if exists players_chet_heat_check;
alter table public.players add constraint players_chet_heat_check check (chet_heat is null or chet_heat in ('mild','salty','savage'));

-- ---------------------------------------------------------------------------
-- Buster in Table Talk (2026-12-17, Ty picked "The Old-School Shark").
-- Buster posts as himself (kind 'player', player_id = Buster). He answers @Buster and replies to
-- his own messages; in "Sometimes" mode he also drops a rare line, mostly after a final he had money on.
-- His lines are written by the chet-chat edge function ({id, as: 'buster'}), which sees only bets
-- on games that have kicked off. Commissioners pick Off / Only when called / Sometimes.
-- ---------------------------------------------------------------------------
alter table public.pool_settings add column if not exists chat_buster text not null default 'sometimes';
do $$ begin
  alter table public.pool_settings add constraint pool_settings_chat_buster check (chat_buster in ('off', 'called', 'sometimes'));
exception when duplicate_object then null; end $$;
alter table public.chat_messages add column if not exists calls_buster boolean not null default false;
alter table public.chat_messages add column if not exists buster_state text;
do $$ begin
  alter table public.chat_messages add constraint chat_messages_buster_state check (buster_state in ('wait', 'working', 'done', 'skip'));
exception when duplicate_object then null; end $$;

create or replace function public.buster_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from players where bot_kind = 'buster' limit 1;
$$;
revoke all on function public.buster_id() from public, anon, authenticated;

-- Should Buster maybe say something? Called = always. A final he bet on: a coin flip. Otherwise rarely.
create or replace function public.chat_buster_wants(p_called boolean, p_kind text, p_game int default null) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare s pool_settings; b uuid := public.buster_id(); last_b timestamptz;
begin
  if b is null then return false; end if;
  select * into s from pool_settings limit 1;
  if not s.chat_on or s.chat_buster = 'off' then return false; end if;
  if p_called then return true; end if;
  if s.chat_buster = 'called' then return false; end if;
  select max(created_at) into last_b from chat_messages where player_id = b and deleted_at is null;
  if p_kind = 'system' then
    return p_game is not null and exists (select 1 from bets where player_id = b and game_id = p_game)
       and (last_b is null or last_b < now() - interval '10 minutes') and random() < 0.5;
  end if;
  return (last_b is null or last_b < now() - interval '45 minutes') and random() < 0.08;
end $$;
revoke all on function public.chat_buster_wants(boolean, text, int) from public, anon, authenticated;

create or replace function public.post_chat(p_body text, p_reply_to bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me players; s pool_settings; b text := btrim(coalesce(p_body, '')); parent chat_messages;
        ids uuid[]; called boolean; called_b boolean; new_id bigint; bid uuid := public.buster_id();
        chet_go boolean; buster_go boolean;
begin
  select * into me from players where id = auth.uid();
  if me.id is null or coalesce(me.is_bot, false) then raise exception 'Only players in the pool can post.'; end if;
  select * into s from pool_settings limit 1;
  if not s.chat_on then raise exception 'Table Talk is closed right now.'; end if;
  if me.chat_muted_until is not null and me.chat_muted_until > now() then
    raise exception 'A commissioner muted you in Table Talk%.',
      case when me.chat_muted_until = 'infinity' then '' else ' until ' || to_char(me.chat_muted_until at time zone 'America/New_York', 'FMDay FMHH12:MI AM') || ' ET' end;
  end if;
  if b = '' then raise exception 'Type something first.'; end if;
  if length(b) > 500 then raise exception 'Keep it under 500 characters.'; end if;
  if (select count(*) from chat_messages where player_id = me.id and created_at > now() - interval '20 seconds') >= 5 then
    raise exception 'Easy. Give it a few seconds.';
  end if;
  if p_reply_to is not null then
    select * into parent from chat_messages where id = p_reply_to and deleted_at is null;
    if parent.id is null then raise exception 'That message is gone.'; end if;
  end if;
  -- @Name for anyone in the pool (longest names first, so "@David A." beats "@David").
  select coalesce(array_agg(p.id), '{}') into ids from players p
   where p.id <> me.id and not coalesce(p.is_bot, false)
     and position(lower('@' || p.display_name) in lower(b)) > 0;
  if parent.kind = 'player' and parent.player_id <> me.id and parent.player_id is distinct from bid
     and not parent.player_id = any(ids) then
    ids := ids || parent.player_id;
  end if;
  called := b ~* '(^|[^a-z0-9])@chet([^a-z0-9]|$)' or coalesce(parent.kind = 'chet', false);
  called_b := b ~* '(^|[^a-z0-9])@buster([^a-z0-9]|$)' or coalesce(parent.player_id = bid, false);
  chet_go := public.chat_chet_wants(called, 'player');
  -- One voice per chime-in: if Chet is already taking an uncalled message, Buster sits it out.
  buster_go := public.chat_buster_wants(called_b, 'player') and (called_b or not chet_go);
  if not called and called_b and chet_go then chet_go := false; end if;
  insert into chat_messages (kind, player_id, body, reply_to, mentions, calls_chet, chet_state, calls_buster, buster_state)
  values ('player', me.id, b, p_reply_to, ids, called, case when chet_go then 'wait' end,
          called_b, case when buster_go then 'wait' end)
  returning id into new_id;
  insert into push_events (kind, player_id, chat_id, dedupe)
  select 'mention', x, new_id, 'mention:' || new_id || ':' || x from unnest(ids) x
  on conflict do nothing;
  return new_id;
end $$;
revoke all on function public.post_chat(text, bigint) from public, anon;
grant execute on function public.post_chat(text, bigint) to authenticated;

create or replace function public.delete_chat(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m chat_messages;
begin
  select * into m from chat_messages where id = p_id;
  if m.id is null or m.deleted_at is not null then return; end if;
  if not (public.is_admin() or (m.player_id = auth.uid() and m.kind = 'player')) then
    raise exception 'Only a commissioner can delete someone else''s message.';
  end if;
  insert into chat_removed (message_id, body, removed_by) values (m.id, m.body, auth.uid()) on conflict do nothing;
  update chat_messages set body = '', deleted_at = now(), deleted_by = auth.uid(),
         chet_state = case when chet_state in ('wait', 'working') then 'skip' else chet_state end,
         buster_state = case when buster_state in ('wait', 'working') then 'skip' else buster_state end
   where id = m.id;
  delete from chat_reactions where message_id = m.id;
end $$;

create or replace function public.clear_chat() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Only a commissioner can clear the board.'; end if;
  insert into chat_removed (message_id, body, removed_by)
    select id, body, auth.uid() from chat_messages where deleted_at is null on conflict do nothing;
  update chat_messages set body = '', deleted_at = now(), deleted_by = auth.uid(),
         chet_state = case when chet_state in ('wait', 'working') then 'skip' else chet_state end,
         buster_state = case when buster_state in ('wait', 'working') then 'skip' else buster_state end
   where deleted_at is null;
  get diagnostics n = row_count;
  delete from chat_reactions where true;
  return n;
end $$;

-- A final drops a line in the chat (Chet's cue, and Buster's if he had money on it).
create or replace function public.chat_on_final() returns trigger
language plpgsql security definer set search_path = public as $$
declare chet_go boolean; buster_go boolean;
begin
  if new.status = 'final' and (tg_op = 'INSERT' or old.status <> 'final') and new.away_score is not null then
    chet_go := public.chat_chet_wants(false, 'system');
    buster_go := public.chat_buster_wants(false, 'system', new.id);
    insert into chat_messages (kind, body, game_id, chet_state, buster_state)
    values ('system', 'FINAL · ' || new.away_team || ' ' || new.away_score || ', ' || new.home_team || ' ' || new.home_score,
            new.id, case when chet_go then 'wait' end, case when buster_go then 'wait' end)
    on conflict do nothing;
  end if;
  return new;
end $$;

-- Wake Chet and/or Buster. Buster waits a little so he never talks over Chet on the same message.
create or replace function public.chat_wake_chet() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.chet_state = 'wait' then
    perform net.http_post(
      url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/chet-chat',
      body := jsonb_build_object('id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 30000);
  end if;
  if new.buster_state = 'wait' then
    perform net.http_post(
      url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/chet-chat',
      body := jsonb_build_object('id', new.id, 'as', 'buster', 'delay', case when new.chet_state = 'wait' then 8 else 0 end),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 45000);
  end if;
  return new;
end $$;

create or replace function public.chat_buster_claim(p_id bigint) returns setof public.chat_messages
language sql security definer set search_path = public as $$
  update chat_messages set buster_state = 'working'
   where id = p_id and buster_state = 'wait' and deleted_at is null and created_at > now() - interval '10 minutes'
  returning *;
$$;
create or replace function public.chat_buster_post(p_id bigint, p_body text) returns bigint
language plpgsql security definer set search_path = public as $$
declare m chat_messages; new_id bigint; bid uuid := public.buster_id();
begin
  select * into m from chat_messages where id = p_id;
  if bid is null or p_body is null or btrim(p_body) = '' or m.deleted_at is not null then
    update chat_messages set buster_state = 'skip' where id = p_id;
    return null;
  end if;
  update chat_messages set buster_state = 'done' where id = p_id;
  insert into chat_messages (kind, player_id, body, reply_to)
  values ('player', bid, left(btrim(p_body), 400), case when m.calls_buster then p_id end)
  returning id into new_id;
  if m.calls_buster and m.player_id is not null then
    insert into push_events (kind, player_id, chat_id, dedupe) values ('mention', m.player_id, new_id, 'mention:' || new_id || ':' || m.player_id)
    on conflict do nothing;
  end if;
  return new_id;
end $$;
revoke all on function public.chat_buster_claim(bigint), public.chat_buster_post(bigint, text) from public, anon, authenticated;
grant execute on function public.chat_buster_claim(bigint), public.chat_buster_post(bigint, text) to service_role;


-- ===== AI cost tracker (2026-12-17) =====
-- ---------------------------------------------------------------------------
-- AI cost tracker (2026-12-17, Ty's ask). Every Claude call made by the edge functions logs its model
-- and token counts here (one row per model attempt, so a refusal fallback shows up as two rows).
-- Commissioners see spend today / last 7 days / since tracking began, by feature, in Admin.
-- Prices are $ per million tokens; edit ai_prices if Anthropic changes them.
-- ---------------------------------------------------------------------------
create table if not exists public.ai_prices (
  model        text primary key,
  input        numeric not null,
  output       numeric not null,
  cache_read   numeric not null,
  cache_write  numeric not null,
  updated_at   timestamptz not null default now()
);
insert into public.ai_prices (model, input, output, cache_read, cache_write) values
  ('claude-opus-5-5', 4, 20, 0.20, 5),
  ('claude-opus-5',   5, 25, 0.50, 6.25),
  ('claude-opus-4-8', 5, 25, 0.50, 6.25)
on conflict (model) do nothing;

create table if not exists public.ai_usage (
  id            bigserial primary key,
  created_at    timestamptz not null default now(),
  feature       text not null,           -- live, recap, greet, chet_chat, buster_chat
  model         text not null,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  cache_read    int not null default 0,
  cache_write   int not null default 0,
  stop_reason   text
);
create index if not exists ai_usage_time on public.ai_usage (created_at);
alter table public.ai_prices enable row level security;
alter table public.ai_usage enable row level security;
revoke all on public.ai_prices, public.ai_usage from anon, authenticated;
grant all on public.ai_prices, public.ai_usage to service_role;
grant usage on sequence public.ai_usage_id_seq to service_role;

-- Cost of one row; unknown models are priced like Opus 5.5 (the default model) so nothing reads $0.
create or replace function public.ai_row_cost(u public.ai_usage) returns numeric
language sql stable security definer set search_path = public as $$
  select (u.input_tokens * p.input + u.output_tokens * p.output + u.cache_read * p.cache_read + u.cache_write * p.cache_write) / 1e6
    from ai_prices p where p.model = coalesce((select model from ai_prices where model = u.model), 'claude-opus-5-5');
$$;
revoke all on function public.ai_row_cost(public.ai_usage) from public, anon, authenticated;

-- Commissioners only. Days are Eastern time; "week" is the last 7 days including today.
create or replace function public.ai_spend()
returns table (feature text, calls_today int, today numeric, calls_week int, week numeric, calls_total int, total numeric, since timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare d0 timestamptz := (date_trunc('day', now() at time zone 'America/New_York')) at time zone 'America/New_York';
begin
  if not public.is_admin() then raise exception 'Only a commissioner can see AI costs.'; end if;
  return query
  select u.feature,
         count(*) filter (where u.created_at >= d0)::int,
         coalesce(sum(public.ai_row_cost(u)) filter (where u.created_at >= d0), 0),
         count(*) filter (where u.created_at >= d0 - interval '6 days')::int,
         coalesce(sum(public.ai_row_cost(u)) filter (where u.created_at >= d0 - interval '6 days'), 0),
         count(*)::int,
         coalesce(sum(public.ai_row_cost(u)), 0),
         min(u.created_at)
    from ai_usage u group by u.feature order by 7 desc;
end $$;
revoke all on function public.ai_spend() from public, anon;
grant execute on function public.ai_spend() to authenticated;

-- ============================================================
-- First name, last name and moniker (2026-12-26)
--
-- players.display_name stays the one name everybody sees, everywhere: standings, Table Talk, Chet, Buster,
-- recaps and alerts. It is the moniker when there is one, else "First Last".
-- Real names live in player_names, which only commissioners and the player can read. Every player's app
-- downloads the players table, so real names must never go there (Ty's rule: others see just the moniker).
-- ============================================================

create table public.player_names (
  player_id  uuid primary key references public.players on delete cascade,
  first_name text,
  last_name  text,
  moniker    text
);
alter table public.player_names enable row level security;
create policy "own name or commissioner" on public.player_names for select to authenticated
  using (player_id = auth.uid() or public.is_admin());
create policy "admin manages names" on public.player_names for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.player_names from anon, authenticated;
grant select, insert, update, delete on public.player_names to authenticated;

-- player_id is filled in once the invited person has signed in.
alter table public.invites
  add column first_name text,
  add column last_name  text,
  add column moniker    text,
  add column player_id  uuid references public.players on delete set null;

-- Trims, squeezes spaces, and turns blank into null.
create or replace function public.clean_name(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(btrim(regexp_replace(p, '\s+', ' ', 'g')), '');
$$;

create or replace function public.shown_name(p_first text, p_last text, p_moniker text) returns text
language sql immutable set search_path = public as $$
  select coalesce(p_moniker, nullif(concat_ws(' ', p_first, p_last), ''));
$$;

-- Raises when a moniker can't be used. p_player / p_email are whose it is, so they don't clash with themselves.
create or replace function public.check_moniker(p_moniker text, p_player uuid, p_email text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if length(p_moniker) < 2 or length(p_moniker) > 20 then raise exception 'A moniker has to be 2 to 20 characters.'; end if;
  if p_moniker ~ '[[:cntrl:]@<>{}]' then raise exception 'A moniker can''t use @, <, >, { or }.'; end if;
  if lower(p_moniker) in ('chet', 'buster') then raise exception '% is taken by the house. Pick another moniker.', p_moniker; end if;
  if exists (select 1 from players where lower(display_name) = lower(p_moniker) and id is distinct from p_player)
     or exists (select 1 from invites where lower(display_name) = lower(p_moniker) and player_id is null
                 and email is distinct from p_email) then
    raise exception 'Someone in the pool already goes by %. Pick another moniker.', p_moniker;
  end if;
end $$;

create or replace function public.invite_names() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.first_name := clean_name(new.first_name); new.last_name := clean_name(new.last_name); new.moniker := clean_name(new.moniker);
  if new.moniker is not null and (tg_op = 'INSERT' or new.moniker is distinct from old.moniker) then
    perform check_moniker(new.moniker, new.player_id, new.email);
  end if;
  new.display_name := coalesce(shown_name(new.first_name, new.last_name, new.moniker), new.display_name);
  return new;
end $$;
create trigger invite_names before insert or update of first_name, last_name, moniker, display_name on public.invites
  for each row execute function public.invite_names();

create or replace function public.player_names_clean() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.first_name := clean_name(new.first_name); new.last_name := clean_name(new.last_name); new.moniker := clean_name(new.moniker);
  if shown_name(new.first_name, new.last_name, new.moniker) is null then
    raise exception 'Enter a name or a moniker.';
  end if;
  -- Only check changes people make themselves. Inside another trigger someone is joining the pool (link_invite):
  -- the invite was already checked, and a sign-in must never fail over a moniker.
  if auth.uid() is not null and pg_trigger_depth() = 1 and new.moniker is not null and (tg_op = 'INSERT' or new.moniker is distinct from old.moniker) then
    perform check_moniker(new.moniker, new.player_id, null);
  end if;
  return new;
end $$;
create trigger player_names_clean before insert or update on public.player_names
  for each row execute function public.player_names_clean();

create or replace function public.player_names_show() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update players set display_name = shown_name(new.first_name, new.last_name, new.moniker) where id = new.player_id;
  return new;
end $$;
create trigger player_names_show after insert or update on public.player_names
  for each row execute function public.player_names_show();

-- Gives a new player record its names and ties the invite to it. Bots have only a display_name.
create or replace function public.link_invite(p_email text, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare inv invites;
begin
  update invites set player_id = p_player where email = p_email returning * into inv;
  if inv.email is null or inv.email like '%@bots.invalid' then return; end if;
  insert into player_names (player_id, first_name, last_name, moniker)
  values (p_player, inv.first_name, inv.last_name,
          coalesce(inv.moniker, case when shown_name(inv.first_name, inv.last_name, null) is null then inv.display_name end))
  on conflict (player_id) do nothing;
end $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv invites;
begin
  select * into inv from invites where email = lower(new.email);
  if found then
    insert into players (id, display_name, is_admin)
    values (new.id, inv.display_name, inv.is_admin)
    on conflict (id) do nothing;
    perform link_invite(inv.email, new.id);
  end if;
  return new;
end $$;

create or replace function public.handle_new_invite() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select u.id into uid from auth.users u where lower(u.email) = new.email limit 1;
  if uid is not null then
    insert into players (id, display_name, is_admin) values (uid, new.display_name, new.is_admin)
    on conflict (id) do nothing;
    perform link_invite(new.email, uid);
  end if;
  return new;
end $$;

-- A player sets or clears their own moniker. Returns the name everyone now sees.
create or replace function public.set_moniker(p_moniker text) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m text := clean_name(p_moniker); n player_names; shown text;
begin
  if not exists (select 1 from players where id = me) then raise exception 'You are not in the pool yet.'; end if;
  select * into n from player_names where player_id = me;
  if m is null and shown_name(n.first_name, n.last_name, null) is null then
    raise exception 'Kevin hasn''t entered your real name yet, so keep a moniker for now.';
  end if;
  update player_names set moniker = m where player_id = me;
  if not found then insert into player_names (player_id, moniker) values (me, m); end if;
  select display_name into shown from players where id = me;
  return shown;
end $$;

revoke all on function public.clean_name(text), public.shown_name(text, text, text), public.check_moniker(text, uuid, text),
  public.invite_names(), public.player_names_clean(), public.player_names_show(), public.link_invite(text, uuid),
  public.handle_new_user(), public.handle_new_invite(), public.set_moniker(text) from public, anon, authenticated;
grant execute on function public.set_moniker(text) to authenticated;

-- People already in the pool keep the name everyone knows them by, as their moniker. Commissioners fill in real names.
update public.invites i set player_id = p.id
  from auth.users u join public.players p on p.id = u.id where lower(u.email) = i.email;
insert into public.player_names (player_id, moniker)
  select p.id, p.display_name from public.players p join auth.users u on u.id = p.id
   where coalesce(u.email, '') not like '%@bots.invalid';
