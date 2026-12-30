\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', case when u = '' then '' else '00000000-0000-0000-0000-00000000000' || u end, false); end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
create or replace function pg_temp.fails(label text, q text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then raise notice 'ok % -> %', label, sqlerrm; return; end;
  raise notice 'FAIL % did not raise', label;
end $$;
insert into invites (email, display_name, is_admin) values ('k@x.com','Kev',true), ('a@x.com','Al',false), ('b@x.com','Bo',false), ('u@bots.invalid','Buster',false);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a','k@x.com'), ('00000000-0000-0000-0000-00000000000b','a@x.com'),
  ('00000000-0000-0000-0000-00000000000c','b@x.com'), ('00000000-0000-0000-0000-00000000000d','u@bots.invalid');
update players set is_bot = true, bot_kind = 'buster' where display_name = 'Buster';
update players set paid = true where display_name <> 'Buster';
insert into adjustments (player_id, amount, reason) values ('00000000-0000-0000-0000-00000000000b', 100, 't'), ('00000000-0000-0000-0000-00000000000c', -20, 't'), ('00000000-0000-0000-0000-00000000000d', 50, 't');
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values ((select id from rounds order by sort_order limit 1), 'A', 'B', now() - interval '1 hour', -1, 40, 'locked');
insert into bets (player_id, game_id, bet_type, pick, amount, line) values ('00000000-0000-0000-0000-00000000000d', (select max(id) from games), 'spread', 'home', 5, -1);

set role authenticated;
select pg_temp.as_user('a');
select set_payouts(40,25,15,10,10);
select pg_temp.eq('on: 4 players', (select count(*) from players), 4::bigint);
select pg_temp.eq('on: 4 in the standings', (select count(*) from get_standings()), 4::bigint);
select pg_temp.eq('on: his bet shows', (select count(*) from bets), 1::bigint);
select pg_temp.eq('on: Kev is 3rd', (select rank from get_standings() where display_name = 'Kev'), 3::bigint);
select pg_temp.as_user('b');
update pool_settings set buster_on = false;
select pg_temp.eq('a player can''t switch it', buster_on(), true);
select pg_temp.as_user('a');
update pool_settings set buster_on = false;
select pg_temp.eq('off', buster_on(), false);
select pg_temp.eq('off: commissioners don''t see him', (select count(*) from players), 3::bigint);
select pg_temp.eq('off: his bet is hidden', (select count(*) from bets), 0::bigint);
select pg_temp.eq('off: his adjustment is hidden', (select count(*) from adjustments), 2::bigint);
select pg_temp.eq('off: Kev moves up', (select rank from get_standings() where display_name = 'Kev'), 2::bigint);
select pg_temp.eq('off: payouts say so', get_payouts() ->> 'buster_on', 'false');
select pg_temp.eq('off: the saved split is kept', get_payouts() -> 'split' ->> 'raffle', '10');
select pg_temp.as_user('b');
select pg_temp.eq('off: players don''t see him', (select count(*) from players), 3::bigint);
select pg_temp.eq('off: not in the standings', (select count(*) from get_standings() where display_name = 'Buster'), 0::bigint);
reset role;
select pg_temp.eq('off: no missed-bet check on him', (select count(*) from under_round_minimum((select id from rounds order by sort_order limit 1)) where display_name = 'Buster'), 0::bigint);
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values ((select id from rounds order by sort_order desc limit 1), 'X', 'Y', now() - interval '1 day', -1, 40, 'final');
select pg_temp.eq('off: nobody is in a raffle', (select count(*) from raffle_entrants()), 0::bigint);
select pg_temp.eq('off: no raffle in the final results', jsonb_typeof(final_results() -> 'raffle'), 'null');
-- $120: 40/90, 25/90, 15/90. Rounded down to 53, 33, 20 (13 for 4th, which nobody holds); the leftover $1 goes to 1st.
select pg_temp.eq('off: raffle money goes to the places', (select string_agg(x->>'prize', ',' order by (x->>'place')::int) from jsonb_array_elements(final_results() -> 'places') x), '54,33,20');
set role authenticated;
select pg_temp.as_user('a');
select pg_temp.fails('no switching once the pool is over', 'update pool_settings set buster_on = true');
update pool_settings set entry_fee = 40;
reset role;
update games set status = 'locked' where home_team = 'Y';
set role authenticated;
update pool_settings set buster_on = true;
select pg_temp.eq('back on: he''s back', (select count(*) from get_standings()), 4::bigint);
select pg_temp.eq('back on: same bankroll', (select bankroll from get_standings() where display_name = 'Buster'), 250::numeric);
select pg_temp.eq('back on: his bet is back', (select count(*) from bets), 1::bigint);
