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
-- The live database has these from the bots work; 0001_pool.sql doesn't.
alter table players add column if not exists is_bot boolean default false, add column if not exists bot_kind text;
insert into invites (email, display_name, is_admin) values ('k@x.com','Kev',true), ('a@x.com','Al',false), ('b@x.com','Bo',false), ('u@bots.invalid','Buster',false), ('p@x.com','Pat',false);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a','k@x.com'), ('00000000-0000-0000-0000-00000000000b','a@x.com'),
  ('00000000-0000-0000-0000-00000000000c','b@x.com'), ('00000000-0000-0000-0000-00000000000d','u@bots.invalid');
update players set is_bot = true, bot_kind = 'buster', paid = true where display_name = 'Buster';
update players set paid = true where display_name in ('Al', 'Bo');
insert into adjustments (player_id, amount, reason) values ('00000000-0000-0000-0000-00000000000b', 100, 't'), ('00000000-0000-0000-0000-00000000000d', 50, 't');

set role authenticated;
select pg_temp.as_user('b');
select pg_temp.eq('players see nothing before a split', get_payouts(), null::jsonb);
select pg_temp.fails('player sets split', 'select set_payouts(100,0,0,0,0)');
select pg_temp.fails('player reads table', 'select * from payouts');
select pg_temp.fails('player draws', 'select draw_raffle()');
select pg_temp.fails('player calls entrants', 'select raffle_entrants()');
select pg_temp.as_user('a');
select pg_temp.eq('Buster not in the pot', get_payouts() ->> 'pot', '80');
update invites set paid = true where email = 'p@x.com';
select pg_temp.eq('paid invite counts', get_payouts() ->> 'pot', '120');
select pg_temp.fails('95%', 'select set_payouts(60,15,10,5,5)');
select pg_temp.fails('negative', 'select set_payouts(110,-10,0,0,0)');
select pg_temp.fails('null', 'select set_payouts(null,100,0,0,0)');
select pg_temp.fails('lock before split', 'select lock_payouts(true)');
select set_payouts(65,20,10,0,5);
select set_payouts(65,15,10,5,5);
select pg_temp.fails('lock before super bowl', 'select lock_payouts(true)');
select pg_temp.fails('draw before lock', 'select draw_raffle()');
select pg_temp.as_user('b');
select pg_temp.eq('player sees split', get_payouts() -> 'split' ->> 'fourth', '5');
select pg_temp.eq('player does not see sent', get_payouts() ? 'sent', false);
reset role;
select pg_temp.as_user('');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000e','p@x.com');
select pg_temp.eq('paid carries over at sign-in', (select paid from players where display_name = 'Pat'), true);
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values ((select id from rounds order by sort_order desc limit 1), 'X', 'Y', now() - interval '1 day', -1, 40, 'final');
set role authenticated;
select pg_temp.as_user('a');
select pg_temp.eq('no double count after sign-in', get_payouts() ->> 'pot', '120');
select lock_payouts(true);
update players set paid = true where display_name = 'Kev';
select pg_temp.eq('late payment changes nothing', get_payouts() ->> 'pot', '120');
select pg_temp.fails('split while locked', 'select set_payouts(100,0,0,0,0)');
select pg_temp.fails('hand-picked loser', $q$select draw_raffle('00000000-0000-0000-0000-00000000000c')$q$);
select pg_temp.eq('only Al beat Buster', draw_raffle(), '00000000-0000-0000-0000-00000000000b'::uuid);
select pg_temp.fails('second draw', 'select draw_raffle()');
select pg_temp.fails('unlock after draw', 'select lock_payouts(false)');
select mark_payout_sent('raffle', true);
select pg_temp.fails('undo after sent', 'select undo_raffle()');
select mark_payout_sent('raffle', false);
select undo_raffle();
select pg_temp.eq('by hand', draw_raffle('00000000-0000-0000-0000-00000000000b'), '00000000-0000-0000-0000-00000000000b'::uuid);
select undo_raffle();
select lock_payouts(false);
select pg_temp.eq('unlocked pot catches up', get_payouts() ->> 'pot', '160');
reset role;
-- Busted Buster: a player who busted later (or in the same game) still beats him; nobody ahead means no raffle.
update players set disqualified = true where display_name in ('Al', 'Bo', 'Kev', 'Pat');
set role authenticated;
select lock_payouts(true);
select pg_temp.fails('nobody beat Buster', 'select draw_raffle()');
-- The other bots count like any player: in the pot when marked paid, and in the raffle when they beat Buster.
select lock_payouts(false);
reset role;
insert into invites (email, display_name) values ('bot-al@bots.invalid', 'Alfred');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000f', 'bot-al@bots.invalid');
update players set is_bot = true, paid = true where display_name = 'Alfred';
insert into adjustments (player_id, amount, reason) values ('00000000-0000-0000-0000-00000000000f', 75, 't');
set role authenticated;
select pg_temp.eq('a paid bot adds to the pot', get_payouts() ->> 'pot', '200');
select lock_payouts(true);
select pg_temp.eq('a bot that beat Buster wins the raffle', draw_raffle(), '00000000-0000-0000-0000-00000000000f'::uuid);
