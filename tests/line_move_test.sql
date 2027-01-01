\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', case when u = '' then '' else '00000000-0000-0000-0000-00000000000' || u end, false); end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
create or replace function pg_temp.bets(g int) returns text language sql as $$
  select string_agg(p.display_name || ' ' || b.pick || ' ' || b.line || ' ' || b.result, ', ' order by b.id) from bets b join players p on p.id = b.player_id where b.game_id = g $$;
-- Table Talk columns the stand-in table lacks.
alter table chat_messages add player_id uuid, add kind text default 'player', add body text, add calls_chet boolean default true, add calls_buster boolean default false,
  add deleted_at timestamptz, add chet_state text default 'working', add created_at timestamptz default now();
-- So are the bots' tables.
alter table players add if not exists is_bot boolean;
create table if not exists bot_bet_log (id bigserial, player_id uuid, game_id int, bet_id bigint, action text, reasoning text);
insert into invites (email, display_name, is_admin) values ('k@x.com', 'Kev', true), ('t@x.com', 'Tye', true), ('p@x.com', 'Pat', false), ('s@x.com', 'Sam', false);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'k@x.com'), ('00000000-0000-0000-0000-00000000000b', 't@x.com'),
  ('00000000-0000-0000-0000-00000000000c', 'p@x.com'), ('00000000-0000-0000-0000-00000000000d', 's@x.com');
insert into push_subscriptions (player_id, endpoint, p256dh, auth) select id, 'https://fcm.googleapis.com/' || display_name, 'k', 'a' from players;
insert into games (id, round_id, away_team, home_team, kickoff, spread, total, status) values
  (1, 1, 'Bengals', 'Colts', now() + interval '1 day', 7, 53.5, 'open'),
  (2, 1, 'Commanders', 'Vikings', now() + interval '1 day', -7, 42.5, 'open'),
  (3, 1, 'Giants', 'Lions', now() + interval '1 day', -5.5, 50.5, 'draft');
update push_events set sent_at = now();

set role authenticated;
select pg_temp.as_user('c');
select place_bet(1, 'spread', 'home', 20); select place_bet(1, 'total', 'over', 5); select place_bet(2, 'spread', 'away', 200 - 25);
select pg_temp.as_user('d');
select place_bet(1, 'spread', 'away', 200);
reset role;
insert into bot_bet_log (game_id, bet_id, action, reasoning) select game_id, id, 'bet', 'Why.' from bets where game_id = 1;
set role authenticated;
select pg_temp.as_user('a');

-- Not moves: a draft, the same number again, a different column.
update games set spread = -6 where id = 3;
update games set spread = 7.0, total = 53.5 where id = 1;
select pg_temp.eq('no announcement yet', (select count(*) from announcements), 0::bigint);

-- A blocked commissioner moves the spread: bets the commissioner can't see are cancelled too.
select pg_temp.as_user('b'); select set_bets_block('00000000-0000-0000-0000-00000000000a', true);
select pg_temp.as_user('a');
select pg_temp.eq('blocked sees none', (select count(*) from bets), 0::bigint);
update games set spread = 6.5 where id = 1;
reset role;
select pg_temp.eq('spread bets cancelled, total and other game kept', pg_temp.bets(1), 'Pat home 7 void, Pat over 53.5 pending, Sam away -7 void');
select pg_temp.eq('bots can bet again', (select string_agg(action || ' ' || reasoning, ', ' order by bet_id) from bot_bet_log), 'error Cancelled, the line moved. Why., bet Why., error Cancelled, the line moved. Why.');
select pg_temp.eq('other game kept', pg_temp.bets(2), 'Pat away 7 pending');
select pg_temp.eq('all-in stake is back', (select settled_bankroll(id) - pending_total(id) from players where display_name = 'Sam'), 200::numeric);
select pg_temp.eq('announced', (select body from announcements), 'Line change: Bengals at Colts. The spread is now Bengals -6.5 (was Bengals -7). Any bets already placed on the spread are cancelled and the money is back in your bankroll. To bet on it, place a new bet before the game locks.');

-- Alerts wait a minute, then each player gets one.
select pg_temp.eq('waits a minute', (select count(*) from push_ready()), 0::bigint);
update push_events set created_at = now() - interval '2 minutes' where kind = 'moved';
insert into push_prefs (player_id, lines) select id, false from players where display_name in ('Sam', 'Tye');
create temp table sent as select endpoint, payload->>'title' title, payload->>'body' body from push_claim();
select pg_temp.eq('Sam (lines alerts off) still told', (select title || ' | ' || regexp_replace(body, '\d+:\d\d .M', 'T') from sent where endpoint like '%Sam'),
  'Bet cancelled: Bengals at Colts | The spread is now Bengals -6.5 (was Bengals -7). Your $200 on Bengals -7 was cancelled and the money is back. Bet again before T ET. You need $10 more in bets this round.');
select pg_temp.eq('Pat has other bets', (select regexp_replace(body, '\d+:\d\d .M', 'T') from sent where endpoint like '%Pat'),
  'The spread is now Bengals -6.5 (was Bengals -7). Your $20 on Colts +7 was cancelled and the money is back. Bet again before T ET.');
select pg_temp.eq('others get the news', (select body from sent where endpoint like '%Kev'), 'The spread is now Bengals -6.5 (was Bengals -7). Any bets placed at the old line are cancelled.');
select pg_temp.eq('lines alerts off: no news', (select count(*) from sent where endpoint like '%Tye'), 0::bigint);

-- They can bet again, on either side.
set role authenticated;
select pg_temp.as_user('d');
select place_bet(1, 'spread', 'home', 50);
reset role;
select pg_temp.eq('rebet at the new line', (select line from bets where amount = 50), 6.5);

-- Locked: the bets stand. Opened again: bets at the old line go.
update games set status = 'locked' where id = 1;
update games set total = 54 where id = 1;
select pg_temp.eq('locked keeps bets', (select count(*) from bets where game_id = 1 and result = 'pending'), 2::bigint);
update games set status = 'open' where id = 1;
select pg_temp.eq('reopened', pg_temp.bets(1), 'Pat home 7 void, Pat over 53.5 void, Sam away -7 void, Sam home 6.5 pending');
-- Kicked off: the bets stand.
update games set kickoff = now() - interval '1 minute' where id = 1;
update games set spread = 3 where id = 1;
select pg_temp.eq('kicked off keeps bets', (select count(*) from bets where game_id = 1 and result = 'pending'), 1::bigint);
select finalize_game(1, 20, 24) from (select pg_temp.as_user('b')) x;
select pg_temp.eq('final leaves cancelled bets alone', pg_temp.bets(1), 'Pat home 7 void, Pat over 53.5 void, Sam away -7 void, Sam home 6.5 win');

-- Chet asks first, and only the same commissioner's later message goes through.
insert into chat_messages (id, player_id) values (1, '00000000-0000-0000-0000-00000000000b'), (2, '00000000-0000-0000-0000-00000000000b'), (3, '00000000-0000-0000-0000-00000000000a');
select pg_temp.as_user('');
select pg_temp.eq('Chet asks', chet_admin_game(1, 2, 'set_line', -6.5)->>'needs_confirmation', 'true');
select pg_temp.eq('asking twice in one message changes nothing', chet_admin_game(1, 2, 'set_line', -6.5)->>'needs_confirmation', 'true');
select pg_temp.eq('someone else asks: not a yes', chet_admin_game(3, 2, 'set_line', -6.5)->>'needs_confirmation', 'true');
select pg_temp.eq('other numbers: not a yes', chet_admin_game(2, 2, 'set_line', -6)->>'needs_confirmation', 'true');
select pg_temp.eq('nothing moved', (select spread from games where id = 2), -7::numeric);
select pg_temp.eq('yes goes through', chet_admin_game(2, 2, 'set_line', -6.5)->>'ok', 'true');
select pg_temp.eq('bets cancelled through Chet', pg_temp.bets(2), 'Pat away 7 void');
select pg_temp.eq('a hidden game needs no yes', chet_admin_game(1, 3, 'set_line', -7)->>'ok', 'true');

-- Taking the line down is a move too; putting one up isn't.
update games set total = null where id = 2;
select pg_temp.eq('taken down', (select body like '%The over/under is now off the board (was 42.5).%' from announcements order by id desc limit 1), true);
create temp table n as select count(*) c from announcements;
update games set total = 43 where id = 2;
select pg_temp.eq('put up', (select count(*) from announcements), (select c from n));
