\set ON_ERROR_STOP 1
-- Setup as superuser
insert into invites values ('kevin@x.com','Kevin',true), ('ty@x.com','Ty',false), ('bri@x.com','Brian',false), ('dave@x.com','Dave',false);
insert into auth.users (id,email) values
 ('00000000-0000-0000-0000-00000000000a','Kevin@x.com'),
 ('00000000-0000-0000-0000-00000000000b','ty@x.com'),
 ('00000000-0000-0000-0000-00000000000c','bri@x.com'),
 ('00000000-0000-0000-0000-00000000000e','stranger@x.com');
-- Dave invited after signing in path
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000d','dave2@x.com');
insert into invites values ('dave2@x.com','Dave2',false);
select display_name, is_admin from players order by 1;

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); end $$;

-- Games (wild card id 1)
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,'Packers','Eagles', now()+interval '1 day', -4.5, 45.5, 'open'),   -- 1
 (1,'Steelers','Ravens', now()-interval '1 hour', -9.5, 44, 'open'),  -- 2 already kicked off
 (1,'Rams','Vikings', now()+interval '1 day', -3, 47, 'draft');       -- 3 not released
set role authenticated;

-- stranger can't see games or bet
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
select count(*) as stranger_sees_games from games;
do $$ begin perform place_bet(1,'spread','home',20); raise exception 'FAIL'; exception when others then raise notice 'ok stranger: %', sqlerrm; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b'); -- Ty
select count(*) as ty_sees_games from games;
do $$ begin perform place_bet(1,'spread','home',5); raise exception 'FAIL'; exception when others then raise notice 'ok min: %', sqlerrm; end $$;
do $$ begin perform place_bet(2,'spread','home',20); raise exception 'FAIL'; exception when others then raise notice 'ok late: %', sqlerrm; end $$;
do $$ begin perform place_bet(3,'spread','home',20); raise exception 'FAIL'; exception when others then raise notice 'ok draft: %', sqlerrm; end $$;
do $$ begin perform place_bet(1,'spread','home',250); raise exception 'FAIL'; exception when others then raise notice 'ok too much: %', sqlerrm; end $$;
do $$ begin perform place_bet(1,'spread','over',20); raise exception 'FAIL'; exception when others then raise notice 'ok badpick: %', sqlerrm; end $$;
select id, pick, amount, line from place_bet(1,'spread','away',100);
select id, pick, amount, line from place_bet(1,'total','over',50);
do $$ begin perform place_bet(1,'spread','home',20); raise exception 'FAIL'; exception when others then raise notice 'ok hedge: %', sqlerrm; end $$;
do $$ begin perform place_bet(1,'total','under',20); raise exception 'FAIL'; exception when others then raise notice 'ok hedge2: %', sqlerrm; end $$;
-- direct insert blocked
do $$ begin insert into bets (player_id,game_id,bet_type,pick,amount,line) values (auth.uid(),1,'spread','home',10,0); raise exception 'FAIL'; exception when others then raise notice 'ok direct insert: %', sqlerrm; end $$;
-- Ty tries to make himself admin
update players set is_admin = true where id = auth.uid();
-- Ty tries to finalize
do $$ begin perform finalize_game(1,0,0); raise exception 'FAIL'; exception when others then raise notice 'ok not admin: %', sqlerrm; end $$;

-- Brian can't see Ty's bets on open game 1
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select count(*) as brian_sees_ty_bets from bets;
select display_name, bankroll, pending, rank from get_standings();

-- Kevin enters a late bet for Brian on game 2
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin perform admin_place_bet('00000000-0000-0000-0000-00000000000c',2,'spread','away',30,false); raise exception 'FAIL'; exception when others then raise notice 'ok admin late needs flag: %', sqlerrm; end $$;
select pick, amount, line from admin_place_bet('00000000-0000-0000-0000-00000000000c',2,'spread','away',30,true);

-- Finalize: Packers 24 @ Eagles 27. Eagles win by 3. Ty took Packers +4.5 -> win. Total 51 > 45.5 over -> win
select finalize_game(1, 24, 27);
-- Steelers 10 @ Ravens 19: Ravens by 9; Brian Steelers +9.5 -> win
select finalize_game(2, 10, 19);
select display_name, bankroll, pending, record, rank from get_standings();
-- correction: Eagles by 7 -> Ty Packers +4.5 loses
select finalize_game(1, 20, 27);
select display_name, bankroll, record from get_standings();
-- push test
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values (2,'A','B', now()+interval '1 day', -3, 40, 'open'); -- 4
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pick, amount from place_bet(4,'spread','home',10);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select finalize_game(4, 17, 20);
select result, net from bets where game_id = 4;

-- penalties round 1: Kevin & Dave2 had no bets
select * from apply_missed_bet_penalties(1);
select * from apply_missed_bet_penalties(1);
select display_name, bankroll from get_standings();
-- Super Bowl DQ
select * from apply_missed_bet_penalties(4);
select display_name, disqualified, rank from get_standings();
reset role;
select display_name, is_admin from players where display_name = 'Ty';
