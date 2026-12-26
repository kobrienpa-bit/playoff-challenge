\set ON_ERROR_STOP 1
insert into invites values ('ty@x.com','Ty',false);
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000b','ty@x.com');
insert into adjustments (player_id, amount, reason) values ('00000000-0000-0000-0000-00000000000b', -182, 'test');
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (3,'Bills','Chiefs', now()+interval '1 day', -2.5, 50, 'open');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
do $$ begin perform place_bet(1,'spread','home',10); raise exception 'FAIL'; exception when others then raise notice 'ok deplete: %', sqlerrm; end $$;
select amount from place_bet(1,'spread','home',18);
do $$ begin perform place_bet(1,'total','over',1); raise exception 'FAIL'; exception when others then raise notice 'ok broke: %', sqlerrm; end $$;
select cancel_bet(id) from bets;
select count(*) from bets;
select display_name, bankroll, rank from get_standings();
