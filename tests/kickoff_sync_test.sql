\set ON_ERROR_STOP 1
insert into invites values ('kevin@x.com','Kevin',true), ('bri@x.com','Brian',false);
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','kevin@x.com'), ('00000000-0000-0000-0000-00000000000c','bri@x.com');
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
-- Feed readings, and a fixed "3 PM Eastern tomorrow" so the overnight rule doesn't depend on when this runs.
create function pg_temp.say(g int, t timestamptz, st text default 'pre') returns bigint language sql as $$
  select count(*) from kickoff_apply(jsonb_build_array(jsonb_build_object('game_id', g, 'start', t, 'state', st)), false, true) $$;
create function pg_temp.k(g int) returns timestamptz language sql as $$ select kickoff from games where id = g $$;
create temp table t as select (date_trunc('day', now() at time zone 'America/New_York') + interval '1 day 15 hours') at time zone 'America/New_York' as pm3;
insert into games (round_id, away_team, home_team, kickoff, spread, total, status)
select 1, a, h, pm3, -3, 45, s from t, (values ('Bengals','Colts','open'), ('Bears','Bills','draft'), ('Jets','Rams','open'),
  ('Lions','Vikings','locked'), ('Browns','Ravens','open'), ('Titans','Raiders','open'), ('Giants','Eagles','open')) v(a, h, s);

-- same time: nothing
select pg_temp.eq('no change', pg_temp.say(1, (select pm3 from t)), 0::bigint);
-- delay: moves at once, still on the schedule, and the closing alert can go out again
insert into push_events (kind, game_id, dedupe, sent_at) values ('closing', 1, 'closing:1', now());
select pg_temp.eq('delay moves', pg_temp.say(1, (select pm3 + interval '90 minutes' from t)), 1::bigint);
select pg_temp.eq('delay time', pg_temp.k(1), (select pm3 + interval '90 minutes' from t));
select pg_temp.eq('still auto', (select kickoff_auto from games where id = 1), true);
select pg_temp.eq('closing alert freed', (select count(*) from push_events where dedupe = 'closing:1'), 0::bigint);
select pg_temp.eq('moved game is watched', (select count(*) from kickoff_due(false) where id = 1), 1::bigint);
-- drafts follow too; moved to another day
select pg_temp.eq('draft moves a day', pg_temp.say(2, (select pm3 + interval '1 day' from t)), 1::bigint);
-- earlier: needs two readings
select pg_temp.eq('earlier waits', pg_temp.say(3, (select pm3 - interval '2 hours' from t)), 0::bigint);
select pg_temp.eq('earlier is rechecked', (select count(*) from kickoff_due(false) where id = 3), 1::bigint);
select pg_temp.eq('earlier confirmed', pg_temp.say(3, (select pm3 - interval '2 hours' from t)), 1::bigint);
select pg_temp.eq('one odd reading', pg_temp.say(6, (select pm3 - interval '2 hours' from t)) + pg_temp.say(6, (select pm3 from t))
  + pg_temp.say(6, (select pm3 - interval '2 hours' from t)), 0::bigint);
-- bad data
select pg_temp.eq('overnight placeholder', pg_temp.say(5, (select pm3 + interval '10 hours' from t)), 0::bigint);
select pg_temp.eq('too far off', pg_temp.say(5, (select pm3 + interval '7 days' from t)), 0::bigint);
select pg_temp.eq('no time', pg_temp.say(5, null), 0::bigint);
select pg_temp.eq('unknown state', pg_temp.say(5, (select pm3 + interval '1 hour' from t), 'post'), 0::bigint);
select pg_temp.eq('unknown game', pg_temp.say(999, (select pm3 from t)), 0::bigint);
select pg_temp.eq('feed down', (select count(*) from kickoff_apply('[]', true, false)), 0::bigint);
select pg_temp.eq('bad data moved nothing', pg_temp.k(5), (select pm3 from t));
-- locked games stay put
select pg_temp.eq('locked early', pg_temp.say(4, (select pm3 + interval '1 hour' from t)), 0::bigint);
update games set kickoff = now() - interval '1 second', kickoff_auto = true where id = 5;
update games set kickoff_auto = true where id = 5;
select pg_temp.eq('kicked off, late delay', pg_temp.say(5, (select pm3 from t)), 0::bigint);
select pg_temp.eq('stays closed', (select game_is_open(g) from games g where id = 5), false);
-- a commissioner's time wins, until he hands it back
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
update games set kickoff = kickoff + interval '30 minutes' where id = 6;
reset role;
select pg_temp.eq('held', (select kickoff_auto from games where id = 6), false);
select pg_temp.eq('feed ignored', pg_temp.say(6, (select pm3 + interval '3 hours' from t)), 0::bigint);
select pg_temp.eq('not checked', (select count(*) from kickoff_due(true) where id = 6), 0::bigint);
update kickoff_checks set full_at = now();
update games set kickoff_auto = true where id = 6;
select pg_temp.eq('checked again soon', (select full_at from kickoff_checks), 'epoch'::timestamptz);
select pg_temp.eq('follows again', pg_temp.say(6, (select pm3 + interval '3 hours' from t)), 1::bigint);
update games set spread = -4 where id = 7;
select pg_temp.eq('other edits keep it on the schedule', (select kickoff_auto from games where id = 7), true);
-- players can't touch any of it
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
set role authenticated;
do $$ begin perform kickoff_apply('[]', true, true); raise notice 'FAIL player ran kickoff_apply'; exception when insufficient_privilege then raise notice 'ok apply refused'; end $$;
do $$ begin perform kickoff_claim(); raise notice 'FAIL player ran kickoff_claim'; exception when insufficient_privilege then raise notice 'ok claim refused'; end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
-- already being played a little before the pool's time: locks now (skipped overnight, when the hour rule applies)
update games set kickoff = now() + interval '10 minutes', kickoff_auto = true where id = 7;
update games set kickoff_auto = true where id = 7;
select pg_temp.eq('started early', pg_temp.say(7, now() - interval '1 minute', 'in'),
  case when extract(hour from (now() - interval '1 minute') at time zone 'America/New_York') < 9 then 0 else 1 end::bigint);
-- how often: hourly for all, then not again for an hour, then only near games
update kickoff_checks set checked_at = 'epoch', full_at = 'epoch';
select pg_temp.eq('hourly claim', (select (kickoff_claim()->>'all')::boolean), true);
select pg_temp.eq('no double claim', kickoff_claim(), null::jsonb);
select pg_temp.eq('unreported check retries in 5 min', (select full_at < now() - interval '54 minutes' from kickoff_checks), true);
select count(*) from kickoff_apply('[]', true, true);
select pg_temp.eq('reported check waits an hour', (select full_at = now() from kickoff_checks) is not null, true);
update kickoff_checks set checked_at = now() - interval '1 minute';
select pg_temp.eq('minute claim', (select (kickoff_claim()->>'all')::boolean), false);
insert into games (round_id, away_team, home_team, kickoff, total, status) values (1, 'Saints', 'Falcons', now() + interval '59 minutes', 40, 'open');
select pg_temp.eq('new game checked next minute', (select full_at from kickoff_checks), 'epoch'::timestamptz);
select pg_temp.eq('new game follows the feed', (select kickoff_auto from games where away_team = 'Saints'), true);
select pg_temp.eq('near game each minute', (select count(*) from kickoff_due(false) where away_team = 'Saints'), 1::bigint);
select pg_temp.eq('far quiet game hourly only', (select count(*) from kickoff_due(false) where id = 4), 0::bigint);
