-- ============================================================
-- Moving a posted line cancels the bets on it (2026-12-26)
--
-- The rule: when Kevin moves a line, it's announced, every bet already placed on that line is cancelled,
-- and players bet again at the new line. One trigger on games does it, so it holds however the line is
-- changed (Admin, Chet, or by hand in the database), and for a commissioner who can't see the bets.
--
--   * Only the line that moved: a new spread leaves the over/under bets alone, and the other way round.
--   * Only while betting is open. Once a game has locked nobody could bet again, so the bets stand.
--     If a line is changed while betting is closed and betting then opens again, bets left at the old line are cancelled.
--   * Cancelled = result 'void', net 0: the stake is available again and stops counting toward the round minimum.
--   * The announcement never says whether anyone had a bet, because bets are sealed until kickoff.
-- ============================================================

create table if not exists public.line_moves (
  id         bigserial primary key,
  game_id    int not null references public.games on delete cascade,
  old_spread numeric,
  new_spread numeric,
  old_total  numeric,
  new_total  numeric,
  moved_by   uuid references public.players on delete set null, -- null when it came through Chet or the dashboard
  created_at timestamptz not null default now()
);
create index if not exists line_moves_game on public.line_moves (game_id);
alter table public.line_moves enable row level security;
revoke all on public.line_moves from anon, authenticated, public;

-- The move that cancelled a bet. Null on a bet a commissioner voided by hand.
alter table public.bets add column if not exists line_move_id bigint references public.line_moves on delete set null;
create index if not exists bets_line_move on public.bets (line_move_id) where line_move_id is not null;

-- "Eagles -3.5", "pick'em", or "off the board" with no spread.
create or replace function public.spread_text(g public.games, p numeric) returns text
language sql stable set search_path = public as $$
  select case when p is null then 'off the board' when p = 0 then 'pick''em'
              when p < 0 then g.home_team || ' -' || public.push_num(-p)
              else g.away_team || ' -' || public.push_num(p) end;
$$;

-- "The spread is now Eagles -3.5 (was Eagles -3). The over/under is now 45 (was 44.5)."
create or replace function public.line_move_text(g public.games, p_old_spread numeric, p_old_total numeric, p_spread boolean, p_total boolean)
returns text language sql stable set search_path = public as $$
  select concat_ws(' ',
    case when p_spread then 'The spread is now ' || public.spread_text(g, g.spread)
      || case when p_old_spread is distinct from g.spread then ' (was ' || public.spread_text(g, p_old_spread) || ')' else '' end || '.' end,
    case when p_total then 'The over/under is now ' || coalesce(public.push_num(g.total), 'off the board')
      || case when p_old_total is distinct from g.total then ' (was ' || coalesce(public.push_num(p_old_total), 'off the board') || ')' else '' end || '.' end);
$$;

create or replace function public.cancel_bets_on_move() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_move bigint; v_spread boolean; v_total boolean; v_what text;
begin
  if new.status <> 'open' or new.kickoff <= now() then return null; end if;

  -- A line moved if it was posted and changed. Putting up a line that was missing isn't a move.
  -- Bets left at an old line (it was changed while betting was closed) count too.
  v_spread := (old.status = 'open' and old.spread is not null and new.spread is distinct from old.spread)
    or exists (select 1 from bets where game_id = new.id and result = 'pending' and bet_type = 'spread'
                and line is distinct from case when pick = 'home' then new.spread else -new.spread end);
  v_total := (old.status = 'open' and old.total is not null and new.total is distinct from old.total)
    or exists (select 1 from bets where game_id = new.id and result = 'pending' and bet_type = 'total'
                and line is distinct from new.total);
  if not v_spread and not v_total then return null; end if;

  insert into line_moves (game_id, old_spread, new_spread, old_total, new_total, moved_by)
  values (new.id, old.spread, new.spread, old.total, new.total, auth.uid()) returning id into v_move;

  update bets set result = 'void', net = 0, line_move_id = v_move
   where game_id = new.id and result = 'pending'
     and ((v_spread and bet_type = 'spread') or (v_total and bet_type = 'total'));

  -- The bots bet once per game. Let them bet this one again.
  if to_regclass('public.bot_bet_log') is not null then
    execute $q$update bot_bet_log set action = 'error', reasoning = 'Cancelled, the line moved. ' || reasoning
                where action = 'bet' and bet_id in (select id from bets where line_move_id = $1)$q$ using v_move;
  end if;

  v_what := case when v_spread and v_total then 'the spread or the over/under' when v_spread then 'the spread' else 'the over/under' end;
  insert into announcements (body) values (
    'Line change: ' || new.away_team || ' at ' || new.home_team || '. '
    || public.line_move_text(new, old.spread, old.total, v_spread, v_total)
    || ' Any bets already placed on ' || v_what || ' are cancelled and the money is back in your bankroll. To bet on it, place a new bet before the game locks.');
  insert into push_events (kind, game_id, dedupe) values ('moved', new.id, 'moved:' || v_move);
  return null;
end $$;
create or replace trigger cancel_bets_on_move after update of spread, total, status on public.games
  for each row execute function public.cancel_bets_on_move();

-- A bet being placed while the line moves waits for the move, and gets the new line.
do $$ declare d text := pg_get_functiondef('public._place_bet(uuid,int,text,text,numeric,uuid,boolean)'::regprocedure);
begin
  if d !~ 'where id = p_game for share;' then
    if d !~ 'select \* into g from games where id = p_game;' then raise exception '_place_bet has changed: add the lock by hand'; end if;
    execute replace(d, 'select * into g from games where id = p_game;', 'select * into g from games where id = p_game for share;');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Alerts
-- ---------------------------------------------------------------------------
alter table public.push_events add column if not exists chat_id bigint references public.chat_messages on delete cascade;
alter table public.push_prefs add column if not exists mentions boolean not null default true;
alter table public.push_events drop constraint if exists push_events_kind_check;
alter table public.push_events add constraint push_events_kind_check
  check (kind in ('lines', 'closing', 'settled', 'final', 'test', 'mention', 'moved'));

-- 'moved' waits until the game's lines have been still for a minute, so a typo fixed right away is one alert.
-- Close to kickoff it doesn't wait.
create or replace function public.push_ready() returns setof public.push_events
language sql stable security definer set search_path = public as $$
  select e.* from push_events e
   where e.sent_at is null
     and e.created_at > now() - interval '6 hours' -- never send stale news
     and case e.kind
           when 'lines' then not exists (select 1 from push_events x where x.kind = 'lines' and x.sent_at is null and x.created_at > now() - interval '1 minute')
           when 'settled' then e.created_at <= now() - interval '1 minute'
           when 'moved' then exists (select 1 from games g where g.id = e.game_id and g.kickoff <= now() + interval '15 minutes')
             or not exists (select 1 from push_events x where x.kind = 'moved' and x.game_id = e.game_id and x.sent_at is null and x.created_at > now() - interval '1 minute')
           else true
         end;
$$;

-- Part of push_claim: adds the line-move alerts to its push_msgs table. Players whose bet was cancelled get their own
-- alert ('cancelled', sent whatever their alert choices are); everyone else gets the news with the 'lines' alerts.
create or replace function public.push_moved(p_events bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare e record; g games; p record; v_moves bigint[]; v_first line_moves; v_text text; v_parts text; v_back numeric; v_n int;
  r_min numeric; r_tot numeric; r_allin boolean;
begin
  for e in select game_id, array_agg(split_part(dedupe, ':', 2)::bigint) as moves from push_events
            where id = any(p_events) and kind = 'moved' group by game_id loop
    select * into g from games where id = e.game_id;
    continue when not public.game_is_open(g);
    v_moves := e.moves;
    select * into v_first from line_moves where id = any(v_moves) order by id limit 1;
    v_text := public.line_move_text(g, v_first.old_spread, v_first.old_total, v_first.old_spread is distinct from g.spread, v_first.old_total is distinct from g.total);
    -- Moved and moved back within the minute, or changed while betting was closed.
    if v_text = '' then v_text := 'The line moved.'; end if;
    select min_bet into r_min from rounds where id = g.round_id;
    for p in select * from push_who loop
      select string_agg(public.push_money(b.amount) || ' on ' || public.push_bet_label(b, g), ' and ' order by b.id), sum(b.amount), count(*)
        into v_parts, v_back, v_n from bets b where b.player_id = p.id and b.line_move_id = any(v_moves) and b.result = 'void';
      if v_parts is not null then
        select coalesce(sum(b.amount), 0), coalesce(bool_or(b.all_in), false) into r_tot, r_allin
          from bets b join games gg on gg.id = b.game_id where b.player_id = p.id and gg.round_id = g.round_id and b.result <> 'void';
        insert into push_msgs values (p.id, 'cancelled', 'Bet cancelled: ' || g.away_team || ' at ' || g.home_team,
          concat_ws(' ', v_text, 'Your ' || v_parts || case when v_n > 1 then ' were' else ' was' end || ' cancelled and the money is back. Bet again before '
            || to_char(g.kickoff at time zone 'America/New_York', 'FMHH12:MI AM') || ' ET.',
            case when r_tot < r_min and not r_allin then 'You need ' || public.push_money(least(r_min - r_tot, p.bank - p.pending)) || ' more in bets this round.' end),
          '/#/bet', 'moved:' || g.id);
      elsif p.bank > 0 or p.pending > 0 then
        insert into push_msgs values (p.id, 'lines', 'Line change: ' || g.away_team || ' at ' || g.home_team,
          concat_ws(' ', v_text, 'Any bets placed at the old line are cancelled.'), '/#/bet', 'moved:' || g.id);
      end if;
    end loop;
  end loop;
end $$;
revoke all on function public.push_moved(bigint[]), public.push_ready(), public.cancel_bets_on_move(),
  public.spread_text(public.games, numeric), public.line_move_text(public.games, numeric, numeric, boolean, boolean) from public, anon, authenticated;

do $$ declare d text := pg_get_functiondef('public.push_claim()'::regprocedure);
begin
  if d !~ 'push_moved' then
    if d !~ '\n  return query\n' or d !~ 'where m\.kind = ''test''' then raise exception 'push_claim has changed: add push_moved by hand'; end if;
    d := replace(d, E'\n  return query\n', E'\n  -- A posted line moved.\n  perform public.push_moved(ev_ids);\n\n  return query\n');
    execute replace(d, 'where m.kind = ''test''', 'where m.kind in (''test'', ''cancelled'')');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Chet (Table Talk). Moving a posted line cancels bets, so Chet has to ask first: the first request only
-- saves the question ('ask_line'), and the move goes through when the same commissioner answers in a later message.
-- It asks whether or not there are bets, because Table Talk is public and bets are sealed.
-- ---------------------------------------------------------------------------
alter table public.chet_admin_log drop constraint if exists chet_admin_log_action_check;
alter table public.chet_admin_log add constraint chet_admin_log_action_check
  check (action in ('set_line', 'open', 'add', 'round', 'ask_line'));

create or replace function public.chet_admin_game(
  p_msg bigint, p_game int, p_action text, p_spread numeric default null, p_total numeric default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m chat_messages; a players; g games; g2 games; v_moves boolean := false;
begin
  select * into m from chat_messages where id = p_msg;
  if not found or m.kind <> 'player' or not m.calls_chet or m.deleted_at is not null
     or m.chet_state <> 'working' or m.created_at < now() - interval '10 minutes' then
    raise exception 'Not a live commissioner request.';
  end if;
  select * into a from players where id = m.player_id;
  if not found or not coalesce(a.is_admin, false) or coalesce(a.is_bot, false) then
    raise exception 'Only a commissioner can do that.';
  end if;
  select * into g from games where id = p_game for update;
  if not found then raise exception 'No such game.'; end if;
  if g.status in ('locked', 'final') or g.kickoff <= now() then
    raise exception '% at % has already kicked off or is locked.', g.away_team, g.home_team;
  end if;

  if p_action = 'set_line' then
    if p_spread is null and p_total is null then raise exception 'No line given.'; end if;
    if p_spread is not null and (abs(p_spread) > 40 or p_spread * 2 <> round(p_spread * 2)) then
      raise exception 'Spread must be a half point between -40 and 40.';
    end if;
    if p_total is not null and (p_total < 20 or p_total > 90 or p_total * 2 <> round(p_total * 2)) then
      raise exception 'Total must be a half point between 20 and 90.';
    end if;
    v_moves := g.status = 'open' and ((g.spread is not null and coalesce(p_spread, g.spread) <> g.spread)
                                   or (g.total is not null and coalesce(p_total, g.total) <> g.total));
    if v_moves and not exists (
        select 1 from chet_admin_log l
         where l.action = 'ask_line' and l.admin_id = a.id and l.game_id = g.id and l.message_id < p_msg
           and l.created_at > now() - interval '30 minutes'
           and (l.before->>'spread')::numeric is not distinct from g.spread and (l.before->>'total')::numeric is not distinct from g.total
           and (l.after->>'spread')::numeric is not distinct from coalesce(p_spread, g.spread)
           and (l.after->>'total')::numeric is not distinct from coalesce(p_total, g.total)) then
      insert into chet_admin_log (message_id, admin_id, game_id, action, before, after)
      values (p_msg, a.id, g.id, 'ask_line', jsonb_build_object('spread', g.spread, 'total', g.total, 'status', g.status),
              jsonb_build_object('spread', coalesce(p_spread, g.spread), 'total', coalesce(p_total, g.total), 'status', g.status));
      return jsonb_build_object('ok', false, 'needs_confirmation', true, 'game', g.away_team || ' at ' || g.home_team,
        'home_spread_now', g.spread, 'total_now', g.total, 'home_spread_new', coalesce(p_spread, g.spread), 'total_new', coalesce(p_total, g.total),
        'note', 'Nothing has changed yet. This line is posted, so moving it cancels every bet already on it. Ask the commissioner to confirm in a new message.');
    end if;
    update games set spread = coalesce(p_spread, spread), total = coalesce(p_total, total) where id = p_game returning * into g2;
  elsif p_action = 'open' then
    if g.status = 'open' then return jsonb_build_object('ok', true, 'already_open', true, 'game', g.away_team || ' at ' || g.home_team); end if;
    if g.spread is null and g.total is null then raise exception 'Set a line before opening that game.'; end if;
    update games set status = 'open' where id = p_game returning * into g2;
  else
    raise exception 'Unknown action.';
  end if;

  insert into chet_admin_log (message_id, admin_id, game_id, action, before, after)
  values (p_msg, a.id, p_game, p_action,
          jsonb_build_object('spread', g.spread, 'total', g.total, 'status', g.status),
          jsonb_build_object('spread', g2.spread, 'total', g2.total, 'status', g2.status));
  return jsonb_build_object('ok', true, 'game', g2.away_team || ' at ' || g2.home_team,
    'home_spread', g2.spread, 'total', g2.total, 'status', g2.status)
    || case when v_moves then jsonb_build_object('note', 'Any bets on the old line are cancelled, the money is back, and players are being alerted.') else '{}'::jsonb end;
end $$;
