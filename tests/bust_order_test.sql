\set ON_ERROR_STOP 1
-- Among players who are out of money, whoever busted first ranks lowest; same game = same place.
insert into invites values ('k@x.com','Kev',true), ('a@x.com','Al',false), ('b@x.com','Bo',false), ('c@x.com','Cy',false), ('d@x.com','Di',false), ('e@x.com','Ed',false);
insert into auth.users (id,email) values
 ('00000000-0000-0000-0000-00000000000a','k@x.com'), ('00000000-0000-0000-0000-0000000000a1','a@x.com'),
 ('00000000-0000-0000-0000-0000000000b1','b@x.com'), ('00000000-0000-0000-0000-0000000000c1','c@x.com'),
 ('00000000-0000-0000-0000-0000000000d1','d@x.com'), ('00000000-0000-0000-0000-0000000000e1','e@x.com');
insert into games (round_id, away_team, home_team, kickoff, spread, total, status) values
 (1,'Bills','Chiefs', now() - interval '3 day', -2.5, 50, 'locked'),   -- 1, earliest
 (1,'Lions','49ers',  now() - interval '2 day', -1.5, 51, 'locked'),   -- 2
 (1,'Jets','Bears',   now() - interval '1 day', -3,   40, 'locked');   -- 3, latest
-- Al and Di lose everything on game 1. Bo wins game 1, then loses it all on game 2.
-- Ed loses all on game 3 (settled FIRST, to prove order goes by the game, not by when it was scored).
-- Cy and Kev keep money.
insert into bets (player_id, game_id, bet_type, pick, amount, line) values
 ('00000000-0000-0000-0000-0000000000a1',1,'spread','away',200, 2.5),
 ('00000000-0000-0000-0000-0000000000d1',1,'total','under',200, 50),
 ('00000000-0000-0000-0000-0000000000b1',1,'spread','home',100,-2.5),
 ('00000000-0000-0000-0000-0000000000b1',2,'spread','away',300, 1.5),
 ('00000000-0000-0000-0000-0000000000e1',3,'spread','away',200, 3),
 ('00000000-0000-0000-0000-0000000000c1',1,'spread','home',50,-2.5);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select finalize_game(3, 0, 30);   -- Ed busts (latest game)
select finalize_game(1, 10, 45);  -- home covers, over: Al and Di bust; Bo +100, Cy +50
select finalize_game(2, 0, 30);   -- Bo busts
select display_name, bankroll, rank from get_standings();
do $$ declare r text; begin
  select string_agg(display_name || ':' || rank, ',' order by rank, display_name) into r from get_standings();
  if r = 'Cy:1,Kev:2,Ed:3,Bo:4,Al:5,Di:5' then raise notice 'ok bust order: %', r; else raise exception 'FAIL bust order: %', r; end if;
  -- The list itself comes back in that order too.
  select string_agg(display_name, ',') into r from (select display_name from get_standings()) x;
  if r like 'Cy,Kev,Ed,Bo,%' then raise notice 'ok row order: %', r; else raise exception 'FAIL row order: %', r; end if;
end $$;
reset role;
-- A top-up brings Al back: no longer busted, ranked by bankroll again.
insert into adjustments (player_id, amount, reason) values ('00000000-0000-0000-0000-0000000000a1', 10, 'test top-up');
-- Players cannot call the helper directly.
set role authenticated;
do $$ declare r text; begin
  select string_agg(display_name || ':' || rank, ',' order by rank, display_name) into r from get_standings();
  if r = 'Cy:1,Kev:2,Al:3,Ed:4,Bo:5,Di:6' then raise notice 'ok after top-up: %', r; else raise exception 'FAIL top-up: %', r; end if;
  begin perform busted_at('00000000-0000-0000-0000-0000000000d1'); raise exception 'FAIL helper callable';
  exception when insufficient_privilege then raise notice 'ok helper is private'; end;
end $$;
reset role;
