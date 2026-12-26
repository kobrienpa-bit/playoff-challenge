\set ON_ERROR_STOP 1
-- A second bet on the same side at the same line adds to the first; a moved line stays separate.
insert into invites values ('ty@x.com','Ty',false);
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000b','ty@x.com');
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,'Steelers','Jaguars', now()+interval '1 hour', -6, 37.5, 'open'),  -- 1
 (1,'Bills','Chiefs', now()+interval '5 hour', -2.5, 50, 'open');      -- 2
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select amount from place_bet(1,'total','over',25);
select amount from place_bet(1,'total','over',25);
select amount from place_bet(1,'spread','away',10);
select amount from place_bet(2,'total','over',5);
reset role;
do $$ declare n int; a numeric; begin
  select count(*), sum(amount) into n, a from bets where game_id = 1 and bet_type = 'total';
  if n = 1 and a = 50 then raise notice 'ok combined into one $50 bet'; else raise exception 'FAIL combine: % bets, $%', n, a; end if;
  select count(*) into n from bets;
  if n = 3 then raise notice 'ok other bets untouched'; else raise exception 'FAIL count %', n; end if;
end $$;
-- Cannot add more than is available ($200 - 50 - 10 - 5 = 135).
set role authenticated;
do $$ begin perform place_bet(1,'total','over',136); raise exception 'FAIL'; exception when others then
  if sqlerrm like 'You only have%' then raise notice 'ok limit: %', sqlerrm; else raise exception 'FAIL limit: %', sqlerrm; end if; end $$;
-- Hedging is still refused.
do $$ begin perform place_bet(1,'total','under',5); raise exception 'FAIL'; exception when others then
  if sqlerrm like 'No hedging%' then raise notice 'ok hedge'; else raise exception 'FAIL hedge: %', sqlerrm; end if; end $$;
reset role;
-- The line moves: a new bet on the same side is a different bet.
update games set total = 40.5 where id = 1;
set role authenticated;
select amount, line from place_bet(1,'total','over',5);
select amount, line from place_bet(1,'total','over',5);
reset role;
do $$ declare r text; begin
  select string_agg(line || ':' || amount, ',' order by line) into r from bets where game_id = 1 and bet_type = 'total';
  if r = '37.5:50,40.5:10' then raise notice 'ok moved line kept separate'; else raise exception 'FAIL moved: %', r; end if;
end $$;
-- A cancelled (void) bet is never added to.
set role authenticated;
select cancel_bet((select id from bets where game_id = 2));
select amount from place_bet(2,'total','over',7);
reset role;
do $$ declare r text; begin
  select string_agg(result || ':' || amount, ',' order by id) into r from bets where game_id = 2;
  if r = 'pending:7' or r = 'void:5,pending:7' then raise notice 'ok cancelled bet left alone'; else raise exception 'FAIL void: %', r; end if;
end $$;
