\set ON_ERROR_STOP 1
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
-- Table Talk and bot pieces the stand-in schema lacks.
create sequence chat_ids;
alter table chat_messages alter id set default nextval('chat_ids'), add kind text, add body text, add created_at timestamptz default now();
alter table players add if not exists is_bot boolean, add if not exists bot_kind text;
create table chet_switch (on_ boolean); insert into chet_switch values (true);
create or replace function public.chat_chet_wants(p_called boolean, p_kind text) returns boolean language sql as 'select on_ from public.chet_switch';
create schema if not exists net;
create table net.calls (body jsonb);
create or replace function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$
  insert into net.calls values (body); select 1::bigint $$;
create function pg_temp.places() returns text language sql as $$
  select string_agg(concat_ws(' ', x->>'place', x->>'name', x->>'prize'), ', ' order by (x->>'place')::int, x->>'name') from jsonb_array_elements(final_results()->'places') x $$;
create function pg_temp.age() returns void language sql as $$ update final_notices set created_at = created_at - interval '4 minutes', woken_at = woken_at - interval '4 minutes' $$;
create function pg_temp.st() returns text language sql as $$ select string_agg(kind || ' ' || state, ', ' order by id) from final_notices $$;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from players where display_name = n $$;

insert into invites (email, display_name, is_admin) values ('k@x.com','Kev',true),('p@x.com','Pat',false),('s@x.com','Sam',false),('a@x.com','Al',false),('v@x.com','Vi',false),('b@x.com','Buster',false);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a','k@x.com'),('00000000-0000-0000-0000-00000000000b','p@x.com'),
 ('00000000-0000-0000-0000-00000000000c','s@x.com'),('00000000-0000-0000-0000-00000000000d','a@x.com'),('00000000-0000-0000-0000-00000000000e','v@x.com'),('00000000-0000-0000-0000-00000000000f','b@x.com');
update players set paid = true;
update players set is_bot = true, bot_kind = 'buster' where display_name = 'Buster';
insert into adjustments (player_id, amount, reason) select pg_temp.id(n), a, 't' from (values ('Buster',800),('Sam',500),('Kev',200),('Vi',400)) v(n,a);
insert into payouts (first, second, third, fourth, raffle) values (40,25,15,10,10);
insert into games (id, round_id, away_team, home_team, kickoff, spread, total, status) values (1, 4, 'X', 'Y', now() - interval '1 hour', -1, 40, 'locked');
-- Everyone but Vi met the Super Bowl minimum.
insert into bets (player_id, game_id, bet_type, pick, amount, line, all_in, result, net) select id, 1, 'total', 'over', 25, 40, false, 'push', 0 from players where display_name <> 'Vi';

select final_tick();
select pg_temp.eq('nothing before the last game is final', pg_temp.st(), null::text);
update games set status = 'final', away_score = 20, home_score = 20 where id = 1;
select pg_temp.eq('no alert just for settling', (select count(*) from push_events where kind = 'final'), 0::bigint);
select final_tick();
select pg_temp.eq('waits for the disqualification', pg_temp.st(), null::text);
update players set disqualified = true where display_name = 'Vi';
-- pot 200, nobody beat Buster: 90 points share it. 88.9, 55.6, 33.3, 22.2 -> 88+2, 55, 33, 22. Pat and Al tie for 3rd.
select pg_temp.eq('Buster skipped, raffle rolled over, tie split', pg_temp.places(), '1 Sam 90, 2 Kev 55, 3 Al 27.5, 3 Pat 27.5');
select final_tick(); select final_tick();
select pg_temp.eq('holds first', pg_temp.st() || '/' || (select count(*) from net.calls), 'winners hold/0');
-- a corrected score in the meantime starts over
insert into adjustments (player_id, amount, reason) values (pg_temp.id('Kev'), 400, 'fix'); select final_tick();
select pg_temp.eq('changed winners start over', pg_temp.st(), 'winners skip, winners hold');
select pg_temp.age(); select final_tick(); select final_tick();
select pg_temp.eq('Chet asked once', (select string_agg(body::text, '') from net.calls), '{"final": 2}');
select pg_temp.eq('claimed once', (select count(*) from chat_final_claim(2)) + (select count(*) from chat_final_claim(2)), 1::bigint);
select chat_final_post(2, 'Kev, well played.'); select chat_final_post(2, 'again');
select pg_temp.eq('the post', (select string_agg(body, '|') from chat_messages), E'\U0001F3C6 FINAL RESULTS\n\nKev, well played.\n\n1st: Kev, $800, wins $90\n2nd: Sam, $700, wins $55\nT3rd: Al, Pat, $200, wins $27.50 each\nRaffle: nobody beat Buster, so that money went to the paid places');
select final_tick(); select pg_temp.age(); select final_tick();
select pg_temp.eq('says it once', pg_temp.st(), 'winners skip, winners done');
-- the phone alert
insert into push_subscriptions (player_id, endpoint, p256dh, auth) values (pg_temp.id('Pat'), 'https://fcm.googleapis.com/e1', 'x', 'y'), (pg_temp.id('Buster'), 'https://fcm.googleapis.com/e2', 'x', 'y');
update push_events set sent_at = now() where kind <> 'final';
select set_config('request.jwt.claim.role', 'service_role', false);
select pg_temp.eq('alert', (select string_agg(endpoint || '|' || (payload->>'title') || '|' || (payload->>'body') || '|' || (payload->>'url'), ';') from push_claim()),
  'https://fcm.googleapis.com/e1|The pool is over: Kev wins|1st Kev (wins $90), 2nd Sam (wins $55), 3rd Al (wins $27.50), 3rd Pat (wins $27.50). You finished tied for 3rd with $200.|/#/chat');
select set_config('request.jwt.claim.role', '', false);
-- winners change after the post; Sam now beats Buster ($1,000); Chet never answers
insert into adjustments (player_id, amount, reason) values (pg_temp.id('Sam'), 500, 'fix'), (pg_temp.id('Kev'), 100, 'fix');
select final_tick(); select pg_temp.age(); select final_tick(); select pg_temp.age(); select final_tick();
select pg_temp.eq('correction, plain wording', (select body from chat_messages order by id desc limit 1), E'\U0001F3C6 CORRECTED FINAL RESULTS\n\nThe pool is over. Sam wins it. Well played.\n\n1st: Sam, $1,200, wins $80\n2nd: Kev, $900, wins $50\nT3rd: Al, Pat, $200, wins $25 each\nRaffle: $20, 1 in the hat, not drawn yet');
-- the raffle, drawn, undone and drawn again before Chet speaks
select final_tick(); select pg_temp.eq('no raffle post before the draw', (select count(*) from final_notices where kind = 'raffle'), 0::bigint);
update payouts set raffle_winner = pg_temp.id('Sam'), raffle_at = now(); select final_tick();
update payouts set raffle_winner = null, raffle_at = null; select final_tick();
select pg_temp.eq('undone draw is dropped', (select state from final_notices where kind = 'raffle'), 'skip');
update payouts set raffle_winner = pg_temp.id('Sam'), raffle_at = now() + interval '1 second'; select final_tick(); select pg_temp.age(); select final_tick();
select chat_final_post((select max(id) from final_notices), 'Sam, you lucky meathead.');
select pg_temp.eq('raffle post', (select body from chat_messages order by id desc limit 1), E'\U0001F39F BEAT BUSTER RAFFLE\n\nSam, you lucky meathead.\n\nSam wins $20.');
select final_tick(); select pg_temp.age(); select final_tick();
select pg_temp.eq('raffle once', (select count(*) from final_notices where kind = 'raffle' and state = 'done'), 1::bigint);
-- a preview is written but never posted; Chet off = alert only
insert into final_notices (kind, sig, facts, state) select 'winners', 'p', final_results(), 'preview';
select pg_temp.eq('preview claims as preview', (select state from chat_final_claim((select max(id) from final_notices))), 'preview');
select pg_temp.eq('and never posts', chat_final_post((select max(id) from final_notices), 'x'), null::bigint);
update chet_switch set on_ = false; delete from chat_messages where true;
insert into adjustments (player_id, amount, reason) values (pg_temp.id('Kev'), 900, 'fix'); select final_tick(); select pg_temp.age(); select final_tick();
select pg_temp.eq('Chet off: no post, still an alert', (select count(*) from chat_messages) || '/' || (select count(*) from push_events where kind = 'final' and sent_at is null and dedupe = 'final:' || (select max(id) from final_notices)), '0/1');
select pg_temp.eq('sweep: long lists fit', length(final_text((select max(id) from final_notices), repeat('x', 5000))) <= 1000, true);
set role authenticated;
do $$ begin perform final_tick(); raise notice 'FAIL player could run it'; exception when insufficient_privilege then raise notice 'ok player cannot run it'; end $$;
do $$ begin perform 1 from final_notices; raise notice 'FAIL player could read'; exception when insufficient_privilege then raise notice 'ok player cannot read'; end $$;
