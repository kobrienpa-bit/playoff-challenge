\set ON_ERROR_STOP 1
insert into invites values ('ty@x.com','Ty',false), ('bo@x.com','Bo',false), ('al@x.com','Al',false);
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000b','ty@x.com'),
  ('00000000-0000-0000-0000-00000000000c','bo@x.com'), ('00000000-0000-0000-0000-00000000000d','al@x.com');
-- Conference round ($25 min): two games, plus the CFP title game in the same round
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (3,'Bills','Chiefs', now()+interval '1 hour', -2.5, 50, 'open'),   -- 1
 (3,'Lions','49ers', now()+interval '5 hour', -1.5, 51, 'open'),    -- 2
 (3,'Ohio St','Texas', now()+interval '2 day', -3, 52, 'open');    -- 3 CFP
-- Al has only $15 left
insert into adjustments (player_id, amount, reason) values ('00000000-0000-0000-0000-00000000000d', -185, 'test');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
-- Ty: $10 + $10 on early games fine, last game needs >= $5
select amount from place_bet(1,'spread','home',10);
select amount from place_bet(2,'total','over',10);
reset role;
update games set kickoff = now() - interval '1 minute' where id in (1,2); -- those kicked off
set role authenticated;
do $$ begin perform place_bet(3,'spread','home',4); raise exception 'FAIL'; exception when others then raise notice 'ok last game: %', sqlerrm; end $$;
select amount from place_bet(3,'spread','home',5);
-- Al: under minimum -> all in
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
do $$ begin perform place_bet(3,'spread','away',10); raise exception 'FAIL'; exception when others then raise notice 'ok all in: %', sqlerrm; end $$;
select amount, all_in from place_bet(3,'spread','away',15);
-- Bo: bets only $10 on the CFP game while... it's the last game so must be 25
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
do $$ begin perform place_bet(3,'total','under',10); raise exception 'FAIL'; exception when others then raise notice 'ok bo last: %', sqlerrm; end $$;
reset role;
-- Bo placed $10 earlier via a sneaky route (simulate early bet) -> under minimum
insert into bets (player_id, game_id, bet_type, pick, amount, line) values ('00000000-0000-0000-0000-00000000000c',1,'spread','away',10,2.5);
insert into invites values ('k@x.com','K',true); insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','k@x.com');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select * from apply_missed_bet_penalties(3);
