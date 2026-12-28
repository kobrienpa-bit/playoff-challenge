\set ON_ERROR_STOP 1
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
-- Stand-in for pg_net: counts the calls.
create schema if not exists net;
create table net.calls (url text);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.calls values (url); select 1::bigint $$;
create function pg_temp.tick() returns bigint language plpgsql as $$
begin delete from net.calls; perform score_tick(); return (select count(*) from net.calls where url like '%/live-scores'); end $$;

select pg_temp.eq('no games, no call', pg_temp.tick(), 0::bigint);
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,'Rams','Vikings', now()+interval '1 minute', -3, 47, 'open'),     -- 1 not started
 (1,'Titans','Raiders', now()-interval '1 hour', -3, 47, 'draft'),    -- 2 never released
 (1,'Jets','Bills', now()-interval '37 hours', -3, 47, 'locked'),     -- 3 too old
 (1,'Bears','Lions', now()-interval '4 hours', -3, 47, 'open'),       -- 4 undone by a commissioner
 (1,'Colts','Texans', now()-interval '4 hours', -3, 47, 'open');      -- 5 the one to check
update games set auto_score = false where id = 4;
select pg_temp.eq('only the kicked-off game', (select array_agg(id) from score_due()), array[5]);
select pg_temp.eq('one call', pg_temp.tick(), 1::bigint);
-- a final that has stood ten minutes is scored, and the checks stop
insert into live_scores (game_id, away_score, home_score, state) values (5, 10, 20, 'post');
select pg_temp.eq('still checked while it waits', pg_temp.tick(), 1::bigint);
select pg_temp.eq('scored', (select array_agg(x) from auto_finalize_from_feed(interval '0') x), array[5]);
select pg_temp.eq('scored, no more calls', pg_temp.tick(), 0::bigint);
-- players can't run it
set role authenticated;
do $$ begin perform score_tick(); raise notice 'FAIL player could call'; exception when insufficient_privilege then raise notice 'ok player cannot call'; end $$;
