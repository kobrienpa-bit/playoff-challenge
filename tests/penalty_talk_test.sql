\set ON_ERROR_STOP 1
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
-- Table Talk pieces the stand-in schema lacks.
create sequence chat_ids;
alter table chat_messages alter id set default nextval('chat_ids'), add kind text, add body text, add mentions uuid[], add created_at timestamptz default now();
alter table players add if not exists is_bot boolean;
create table chet_switch (on_ boolean); insert into chet_switch values (true);
create or replace function public.chat_chet_wants(p_called boolean, p_kind text) returns boolean language sql as 'select on_ from public.chet_switch';
create schema if not exists net;
create table net.calls (body jsonb);
create or replace function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.calls values (body); select 1::bigint $$;
create function pg_temp.names(n bigint) returns text language sql as $$
  select string_agg(p.display_name || coalesce(' ' || (h->>'amount'), ''), ', ' order by p.display_name)
    from penalty_notices x, jsonb_array_elements(x.hits) h join players p on p.id = (h->>'player_id')::uuid where x.id = n $$;

insert into invites (email, display_name, is_admin) values ('k@x.com','Kev',true),('p@x.com','Pat',false),('s@x.com','Sam',false),('a@x.com','Al',false),('v@x.com','Vi',false),('b@x.com','Bot',false);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a','k@x.com'),('00000000-0000-0000-0000-00000000000b','p@x.com'),
 ('00000000-0000-0000-0000-00000000000c','s@x.com'),('00000000-0000-0000-0000-00000000000d','a@x.com'),('00000000-0000-0000-0000-00000000000e','v@x.com'),('00000000-0000-0000-0000-00000000000f','b@x.com');
update players set is_bot = true where display_name = 'Bot';
insert into games (id, round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,1,'Rams','Vikings', now()+interval '30 minutes', -3, 47, 'open'),
 (2,1,'Jets','Bills',   now()+interval '3 hours', -3, 47, 'open'),
 (3,1,'Bears','Lions',  now()+interval '9 hours', -3, 47, 'draft');
insert into bets (player_id, game_id, bet_type, pick, amount, line, all_in, result) select id, 2, 'total', 'over', 10, 47, false, 'pending' from players where display_name='Kev'; -- meets it, on the sealed last game
insert into bets (player_id, game_id, bet_type, pick, amount, line, all_in, result) select id, 1, 'total', 'over', 5, 47, false, 'pending' from players where display_name='Pat'; -- short
insert into bets (player_id, game_id, bet_type, pick, amount, line, all_in, result) select id, 1, 'total', 'over', 5, 47, true, 'pending' from players where display_name='Al';  -- all in
insert into bets (player_id, game_id, bet_type, pick, amount, line, all_in, result) select id, 1, 'total', 'over', 50, 47, false, 'void' from players where display_name='Vi'; -- cancelled

select penalty_tick();
select pg_temp.eq('too early: a later game is open', (select count(*) from penalty_notices), 0::bigint);
update games set kickoff = now() + interval '60 minutes' where id = 2;
update chet_switch set on_ = false; select penalty_tick();
select pg_temp.eq('Chet off, no warning', (select count(*) from penalty_notices), 0::bigint);
update chet_switch set on_ = true; select penalty_tick(); select penalty_tick();
select pg_temp.eq('one warning, one call', (select (select count(*) from penalty_notices) || '/' || (select count(*) from net.calls)), '1/1');
select pg_temp.eq('short, cancelled and no-bet players; not all-in, met, or bots', pg_temp.names(1), 'Pat, Sam, Vi');
select pg_temp.eq('claimed once', (select count(*) from chat_penalty_claim(1)) + (select count(*) from chat_penalty_claim(1)), 1::bigint);
select chat_penalty_post(1, 'Pat, Sam, Vi: pay up.'); select chat_penalty_post(1, 'again');
select pg_temp.eq('posted once', (select string_agg(body, '|') from chat_messages), 'Pat, Sam, Vi: pay up.');
select pg_temp.eq('each is alerted', (select count(*) from push_events where kind = 'mention'), 3::bigint);
update games set kickoff = kickoff - interval '10 minutes' where id = 2; select penalty_tick();
select pg_temp.eq('a small time change does not repeat it', (select count(*) from penalty_notices), 1::bigint);
-- a later game opens: warn again near its lock; the edge function never answers, so the plain text goes out
update games set status = 'locked' where id in (1, 2);
update games set status = 'open', kickoff = now() + interval '4 hours' where id = 3; select penalty_tick();
update penalty_notices set kickoff = now() - interval '5 hours' where id = 1;
update games set kickoff = now() + interval '59 minutes' where id = 3; select penalty_tick();
select pg_temp.eq('new last game warns again', (select count(*) from penalty_notices), 2::bigint);
update penalty_notices set created_at = now() - interval '4 minutes' where id = 2; select penalty_tick();
select pg_temp.eq('plain wording', (select regexp_replace(body, 'before .* ET', 'before T') from chat_messages order by id desc limit 1),
  'Last call for the ' || (select name from rounds where id = 1) || '. Still under the $10 round minimum: Pat, Sam, Vi. Get it in before T or it costs you $25.');

-- charging
update games set status = 'locked' where id = 3;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select pg_temp.eq('charged rows returned', (select count(*) from apply_missed_bet_penalties(1)), 4::bigint);
select pg_temp.eq('announced, bots too', pg_temp.names(3), 'Bot 25, Pat 25, Sam 25, Vi 25');
select chat_penalty_post(3, null);
select pg_temp.eq('plain charge', (select body from chat_messages order by id desc limit 1),
  'Penalties are in for the ' || (select name from rounds where id = 1) || '. Under the $10 round minimum: Bot (-$25), Pat (-$25), Sam (-$25), Vi (-$25).');
select pg_temp.eq('charging again still charges 4', (select count(*) from apply_missed_bet_penalties(1)), 4::bigint);
select pg_temp.eq('but announces nothing', (select count(*) from penalty_notices), 3::bigint);
select pg_temp.eq('bankroll hit once', (select settled_bankroll(id) from players where display_name = 'Sam'), 175::numeric);
-- Super Bowl disqualifies
select pg_temp.eq('dq', (select count(*) from apply_missed_bet_penalties(4)), 6::bigint);
select pg_temp.eq('dq announced', (select hits->0->>'amount' is null and jsonb_array_length(hits) = 6 from penalty_notices where id = 4), true);
-- a chat failure never blocks the charge
drop table net.calls;
update players set disqualified = false; 
select pg_temp.eq('charge survives a chat failure', (select count(*) from apply_missed_bet_penalties(2)), 6::bigint);
select pg_temp.eq('and it stuck', (select count(*) from adjustments where round_id = 2), 6::bigint);
set role authenticated;
do $$ begin perform penalty_tick(); raise notice 'FAIL player could run it'; exception when insufficient_privilege then raise notice 'ok player cannot run it'; end $$;
do $$ begin perform 1 from penalty_notices; raise notice 'FAIL player could read'; exception when insufficient_privilege then raise notice 'ok player cannot read notices'; end $$;
