\set ON_ERROR_STOP 1
insert into invites values ('kevin@x.com','Kevin',true), ('bri@x.com','Brian',false);
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','kevin@x.com'), ('00000000-0000-0000-0000-00000000000c','bri@x.com');
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,'Packers','Eagles', now()-interval '4 hours', -4.5, 45.5, 'open'),  -- 1
 (1,'Steelers','Ravens', now()-interval '4 hours', -9.5, 44, 'open'),   -- 2
 (1,'Rams','Vikings', now()+interval '1 day', -3, 47, 'open');          -- 3 not started
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select admin_place_bet('00000000-0000-0000-0000-00000000000c',1,'spread','away',40,true);
select admin_place_bet('00000000-0000-0000-0000-00000000000c',2,'total','over',30,true);
select set_config('request.jwt.claim.sub', '', false);

-- still playing: nothing happens
insert into live_scores (game_id, away_score, home_score, state) values (1, 20, 24, 'in');
select pg_temp.eq('in progress not scored', (select count(*) from auto_finalize_from_feed()), 0::bigint);
-- feed says final: the clock starts, nothing yet
insert into live_scores (game_id, away_score, home_score, state) values (1, 24, 27, 'post')
  on conflict (game_id) do update set away_score = excluded.away_score, home_score = excluded.home_score, state = excluded.state;
select pg_temp.eq('final_since set', (select final_since is not null from live_scores where game_id = 1), true);
select pg_temp.eq('too soon', (select count(*) from auto_finalize_from_feed()), 0::bigint);
-- nine minutes in, the feed corrects the score: the clock starts again
update live_scores set final_since = now() - interval '9 minutes' where game_id = 1;
alter table live_scores disable trigger track_final_since;
update live_scores set final_since = now() - interval '9 minutes' where game_id = 1;
alter table live_scores enable trigger track_final_since;
update live_scores set away_score = 24, home_score = 30 where game_id = 1;
select pg_temp.eq('correction restarts clock', (select final_since > now() - interval '1 minute' from live_scores where game_id = 1), true);
-- same score seen again and again keeps the clock
alter table live_scores disable trigger track_final_since;
update live_scores set final_since = now() - interval '11 minutes' where game_id = 1;
alter table live_scores enable trigger track_final_since;
update live_scores set away_score = 24, home_score = 30, state = 'post' where game_id = 1;
select pg_temp.eq('same score keeps clock', (select final_since < now() - interval '10 minutes' from live_scores where game_id = 1), true);
select pg_temp.eq('scored after wait', (select array_agg(x) from auto_finalize_from_feed() x), array[1]);
select pg_temp.eq('game final', (select status || ' ' || away_score || '-' || home_score || ' ' || scored_by_feed from games where id = 1), 'final 24-30 true');
-- Packers +4.5 lost by 6 -> loss
select pg_temp.eq('bet settled', (select result || ' ' || net from bets where game_id = 1), 'loss -40');
select pg_temp.eq('not twice', (select count(*) from auto_finalize_from_feed()), 0::bigint);

-- players can't call it
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
do $$ begin perform auto_finalize_from_feed(interval '0'); raise notice 'FAIL player could call'; exception when insufficient_privilege then raise notice 'ok player cannot call'; end $$;
do $$ begin perform _settle_game(2, 0, 0, false); raise notice 'FAIL player could settle'; exception when insufficient_privilege then raise notice 'ok player cannot settle'; end $$;
-- commissioner corrects the score: bets settle again
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select finalize_game(1, 24, 27);
select pg_temp.eq('correction resettles', (select result || ' ' || net from bets where game_id = 1), 'win 40');
select pg_temp.eq('correction marks manual', (select scored_by_feed from games where id = 1), false);
-- commissioner undoes it: the feed leaves the game alone
select reopen_game(1);
reset role;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.eq('undo stops feed', (select count(*) from auto_finalize_from_feed(interval '0')), 0::bigint);
select pg_temp.eq('still locked', (select status from games where id = 1), 'locked');
-- a game the commissioner already scored is never touched
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select finalize_game(2, 10, 19);
select set_config('request.jwt.claim.sub', '', false);
insert into live_scores (game_id, away_score, home_score, state) values (2, 40, 40, 'post');
select pg_temp.eq('manual final kept', (select count(*) from auto_finalize_from_feed(interval '0')), 0::bigint);
select pg_temp.eq('manual score kept', (select away_score || '-' || home_score from games where id = 2), '10-19');
-- a game that hasn't kicked off is never scored
insert into live_scores (game_id, away_score, home_score, state) values (3, 0, 0, 'post');
select pg_temp.eq('unstarted never', (select count(*) from auto_finalize_from_feed(interval '0')), 0::bigint);
