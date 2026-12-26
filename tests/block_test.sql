\set ON_ERROR_STOP 1
insert into invites values ('kevin@x.com','Kevin',true), ('ty@x.com','Ty',true), ('bri@x.com','Brian',false), ('dave@x.com','Dave',false);
insert into auth.users (id,email) values
 ('00000000-0000-0000-0000-00000000000a','kevin@x.com'),
 ('00000000-0000-0000-0000-00000000000b','ty@x.com'),
 ('00000000-0000-0000-0000-00000000000c','bri@x.com'),
 ('00000000-0000-0000-0000-00000000000d','dave@x.com');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || u, false); end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
create or replace function pg_temp.fails(label text, q text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then raise notice 'ok % -> %', label, sqlerrm; return; end;
  raise notice 'FAIL % did not raise', label;
end $$;
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,'Packers','Eagles', now()+interval '1 day', -4.5, 45.5, 'open'),   -- 1 not started
 (1,'Steelers','Ravens', now()-interval '1 hour', -9.5, 44, 'open'),  -- 2 kicked off
 (1,'Bills','Chiefs', now()+interval '1 day', -2.5, 47, 'open');   -- 3 no bets (moving a line cancels the bets on it)
set role authenticated;
select pg_temp.as_user('c'); select place_bet(1,'spread','home',40);
select pg_temp.as_user('d'); select place_bet(1,'total','over',30);
select pg_temp.as_user('b'); select place_bet(1,'spread','away',20);   -- Ty's own
select pg_temp.as_user('a'); select admin_place_bet('00000000-0000-0000-0000-00000000000c',2,'spread','away',30,true);

-- Before any block: both admins see all 4
select pg_temp.as_user('b'); select pg_temp.eq('ty sees all before', (select count(*) from bets), 4::bigint);
-- Brian (player) can't block
select pg_temp.as_user('c');
select pg_temp.fails('player cannot block', $q$select set_bets_block('00000000-0000-0000-0000-00000000000b', true)$q$);
update players set bets_blocked = true where display_name = 'Ty';
select pg_temp.eq('player direct update no effect', (select bets_blocked from players where display_name='Ty'), false);
select pg_temp.fails('pending_total not callable', $q$select pending_total('00000000-0000-0000-0000-00000000000b')$q$);
-- Kevin: can't block himself, can't block a non-admin, blocks Ty
select pg_temp.as_user('a');
select pg_temp.fails('cannot block self', $q$select set_bets_block('00000000-0000-0000-0000-00000000000a', true)$q$);
select pg_temp.fails('cannot block non-admin', $q$select set_bets_block('00000000-0000-0000-0000-00000000000c', true)$q$);
select set_bets_block('00000000-0000-0000-0000-00000000000b', true);
select pg_temp.eq('blocked_by', (select bets_blocked_by::text from players where display_name='Ty'), '00000000-0000-0000-0000-00000000000a');

-- Ty is blocked
select pg_temp.as_user('b');
select pg_temp.eq('ty sees own + kicked off', (select count(*) from bets), 2::bigint);
select pg_temp.eq('ty still admin', is_admin(), true);
select pg_temp.fails('unblock self rpc', $q$select set_bets_block('00000000-0000-0000-0000-00000000000b', false)$q$);
select pg_temp.fails('unblock self direct', $q$update players set bets_blocked = false where id = auth.uid()$q$);
-- A blocked commissioner can still block the other one, so both are blocked at once...
select set_bets_block('00000000-0000-0000-0000-00000000000a', true);
select pg_temp.eq('both blocked', (select count(*) from players where bets_blocked), 2::bigint);
select pg_temp.eq('kevin blocked by ty', (select bets_blocked_by::text from players where display_name='Kevin'), '00000000-0000-0000-0000-00000000000b');
select pg_temp.fails('still cannot unblock self', $q$select set_bets_block('00000000-0000-0000-0000-00000000000b', false)$q$);
-- ...and can unblock the other one so they can fix a bet.
select set_bets_block('00000000-0000-0000-0000-00000000000a', false);
select pg_temp.eq('blocked ty unblocked kevin', (select bets_blocked from players where display_name='Kevin'), false);
select pg_temp.fails('promote brian', $q$update players set is_admin = true where display_name = 'Brian'$q$);
select pg_temp.fails('demote kevin', $q$update players set is_admin = false where display_name = 'Kevin'$q$);
select pg_temp.fails('demote self', $q$update players set is_admin = false where id = auth.uid()$q$);
select pg_temp.fails('delete kevin', $q$delete from players where display_name = 'Kevin'$q$);
select pg_temp.fails('invite admin', $q$insert into invites values ('new@x.com','New',true)$q$);
select pg_temp.fails('upgrade invite', $q$update invites set is_admin = true where email = 'bri@x.com'$q$);
insert into invites values ('plain@x.com','Plain',false);
select pg_temp.fails('lock early', $q$update games set status = 'locked' where id = 1$q$);
select pg_temp.fails('score early', $q$select finalize_game(1, 10, 20)$q$);
select pg_temp.fails('kickoff earlier', $q$update games set kickoff = now() - interval '1 minute' where id = 1$q$);
update games set kickoff = kickoff + interval '1 hour' where id = 1;
update games set spread = -5 where id = 3;
select pg_temp.eq('can still edit lines / later kickoff', (select spread from games where id = 3), -5::numeric);
-- A blocked commissioner can still enter bets for others, without learning about their other bets.
select pg_temp.eq('enter bet for dave returns nothing', (select admin_place_bet('00000000-0000-0000-0000-00000000000d',1,'spread','home',10,false)) is null, true);
select pg_temp.eq('repeat for dave returns nothing', (select admin_place_bet('00000000-0000-0000-0000-00000000000d',1,'spread','home',5,false)) is null, true);
select pg_temp.eq('dave bet stays hidden', (select count(*) from bets where player_id = '00000000-0000-0000-0000-00000000000d'), 0::bigint);
do $$ begin
  perform admin_place_bet('00000000-0000-0000-0000-00000000000c',1,'spread','away',10,false);
  raise notice 'FAIL hedge for brian did not raise';
exception when others then
  if sqlerrm like '%hedg%' or sqlerrm like '%other side%' then raise notice 'FAIL hedge message leaks: %', sqlerrm;
  else raise notice 'ok hedge for brian -> %', sqlerrm; end if;
end $$;
do $$ begin
  perform admin_place_bet('00000000-0000-0000-0000-00000000000c',1,'total','over',190,false);
  raise notice 'FAIL overspend for brian did not raise';
exception when others then
  if sqlerrm like '%$%' then raise notice 'FAIL bankroll message leaks: %', sqlerrm;
  else raise notice 'ok overspend for brian -> %', sqlerrm; end if;
end $$;
select pg_temp.fails('still no bet on a draft game', $q$select admin_place_bet('00000000-0000-0000-0000-00000000000c',99,'spread','away',10,false)$q$);
select pg_temp.fails('cancel hidden bet by id', $q$select cancel_bet(1)$q$);
select pg_temp.fails('penalties before kickoff', $q$select * from apply_missed_bet_penalties(1)$q$);
update bets set amount = 999 where game_id = 1;
delete from bets where game_id = 1 and player_id <> auth.uid();
update players set paid = true where display_name = 'Brian';
select pg_temp.eq('other player edits still work', (select paid from players where display_name='Brian'), true);
-- Kevin checks nothing leaked or changed, then unblocks
select pg_temp.as_user('a');
select pg_temp.eq('hidden bets untouched', (select count(*) from bets where game_id = 1 and amount <> 999), 3::bigint);
select pg_temp.eq('dave bet merged to 15', (select amount from bets where player_id = '00000000-0000-0000-0000-00000000000d' and bet_type = 'spread'), 15::numeric);
select pg_temp.eq('kevin sees all', (select count(*) from bets), 5::bigint);
select pg_temp.fails('last unblocked admin cannot step down', $q$update players set is_admin = false where id = auth.uid()$q$);
select set_bets_block('00000000-0000-0000-0000-00000000000b', false);
select pg_temp.as_user('b');
select pg_temp.eq('ty sees all after unblock', (select count(*) from bets), 5::bigint);
select pg_temp.eq('blocked_by cleared', (select bets_blocked_by is null from players where display_name='Ty'), true);
-- Demoting a blocked admin clears the block
select pg_temp.as_user('a'); select set_bets_block('00000000-0000-0000-0000-00000000000b', true);
update players set is_admin = false where display_name = 'Ty';
select pg_temp.eq('demote clears block', (select bets_blocked from players where display_name='Ty'), false);
select pg_temp.as_user('b'); select pg_temp.eq('ex-admin sees like a player', (select count(*) from bets), 2::bigint);
