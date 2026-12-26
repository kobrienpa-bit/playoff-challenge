\set ON_ERROR_STOP 1
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', case when u = '' then '' else '00000000-0000-0000-0000-00000000000' || u end, false); end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
insert into invites (email, first_name, last_name, moniker, display_name) values
  ('sam@x.com', 'Sam', 'Jones', 'Slick', 'x'), ('pat@x.com', 'Pat', 'Smith', null, 'x'), ('kob@x.com', null, null, 'KOB', 'x');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'sam@x.com'),
  ('00000000-0000-0000-0000-00000000000b', 'pat@x.com'), ('00000000-0000-0000-0000-00000000000c', 'kob@x.com'),
  ('00000000-0000-0000-0000-00000000000d', 'stranger@x.com');
set role authenticated;
select pg_temp.as_user('b');
select pg_temp.eq('moniker has a real name', real_name('00000000-0000-0000-0000-00000000000a'), 'Sam Jones');
select pg_temp.eq('no moniker, full name', real_name('00000000-0000-0000-0000-00000000000b'), 'Pat Smith');
select pg_temp.eq('no real name on file', real_name('00000000-0000-0000-0000-00000000000c'), null::text);
select pg_temp.eq('table still closed', (select count(*) from player_names), 1::bigint);
select pg_temp.as_user('d');
select pg_temp.eq('not in the pool, sees nothing', real_name('00000000-0000-0000-0000-00000000000a'), null::text);
reset role;
select pg_temp.as_user('');
insert into invites (email, first_name, last_name, display_name) values ('pat2@x.com', 'pat', 'Smythe', 'x'), ('cher@x.com', 'Cher', null, 'x');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000e', 'pat2@x.com'), ('00000000-0000-0000-0000-00000000000f', 'cher@x.com');
select pg_temp.eq('same initial: both grow', (select string_agg(display_name, ',' order by display_name collate "C") from players where lower(display_name) like 'pat%'), 'Pat Smi,pat Smy');
select pg_temp.eq('one name only', (select display_name from players where id = '00000000-0000-0000-0000-00000000000f'), 'Cher');
update player_names set moniker = 'Ace' where player_id = '00000000-0000-0000-0000-00000000000e';
select pg_temp.eq('shrinks again', (select string_agg(display_name, ',' order by display_name) from players where display_name ilike 'pat%'), 'Pat S');
select pg_temp.eq('signed-out visitors cannot call it', has_function_privilege('anon', 'real_name(uuid)', 'execute'), false);
