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
insert into invites (email, display_name, is_admin) values ('kevin@x.com', 'KOB', true), ('bot-al@bots.invalid', 'Al bot', false);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'kevin@x.com'), ('00000000-0000-0000-0000-00000000000f', 'bot-al@bots.invalid');
select pg_temp.eq('old-style invite becomes a moniker', (select moniker from player_names where player_id = '00000000-0000-0000-0000-00000000000a'), 'KOB');
select pg_temp.eq('bots get no name row', (select count(*) from player_names), 1::bigint);

set role authenticated;
select pg_temp.as_user('a');
insert into invites (email, first_name, last_name, moniker, display_name) values ('pat@x.com', ' Pat ', 'Smith', '', 'x'), ('sam@x.com', 'Sam', 'Jones', 'Slick', 'x');
select pg_temp.eq('invite shows full name', (select display_name from invites where email = 'pat@x.com'), 'Pat Smith');
select pg_temp.eq('invite shows moniker', (select display_name from invites where email = 'sam@x.com'), 'Slick');
select pg_temp.fails('invite with a taken moniker', $q$insert into invites (email, first_name, last_name, moniker, display_name) values ('z@x.com', 'Z', 'Z', 'slick', 'x')$q$);
reset role;
select pg_temp.as_user('');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000b', 'pat@x.com'), ('00000000-0000-0000-0000-00000000000c', 'sam@x.com');
select pg_temp.eq('no pending invites left', (select count(*) from invites where player_id is null), 0::bigint);

set role authenticated;
select pg_temp.as_user('b');
select pg_temp.eq('sees only own real name', (select string_agg(first_name, ',') from player_names), 'Pat');
select pg_temp.eq('shown names', (select string_agg(display_name, ',' order by display_name) from players), 'Al bot,KOB,Pat S,Slick');
select pg_temp.eq('no invites for players', (select count(*) from invites), 0::bigint);
select pg_temp.eq('set moniker', set_moniker('  The   Closer '), 'The Closer');
select pg_temp.eq('standings use it', (select count(*) from get_standings() where display_name = 'The Closer'), 1::bigint);
select pg_temp.fails('taken', $q$select set_moniker('sLiCk')$q$);
select pg_temp.fails('reserved', $q$select set_moniker('Chet')$q$);
select pg_temp.fails('too long', $q$select set_moniker('abcdefghijklmnopqrstu')$q$);
select pg_temp.fails('at sign', $q$select set_moniker('@everyone')$q$);
select pg_temp.eq('same again is fine', set_moniker('the closer'), 'the closer');
select pg_temp.eq('clear goes back to first name and initial', set_moniker(''), 'Pat S');
update player_names set first_name = 'Hacked';
update players set display_name = 'Hacked';
select pg_temp.eq('cannot edit real name directly', (select display_name from players where id = auth.uid()), 'Pat S');
select pg_temp.fails('insert name row', $q$insert into player_names (player_id, moniker) values ('00000000-0000-0000-0000-00000000000f', 'Boo')$q$);

select pg_temp.as_user('a');
select pg_temp.fails('admin with no real name cannot clear', $q$select set_moniker('')$q$);
update player_names set first_name = 'Kevin', last_name = 'Example' where player_id = auth.uid();
select pg_temp.eq('real name does not change shown name', (select display_name from players where id = auth.uid()), 'KOB');
select pg_temp.fails('admin cannot blank all names', $q$update player_names set first_name = '', last_name = '', moniker = '' where player_id = auth.uid()$q$);
select pg_temp.eq('admin sees all names', (select count(*) from player_names), 3::bigint);
-- Someone who signed in before being invited.
reset role; select pg_temp.as_user('');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000d', 'late@x.com');
set role authenticated; select pg_temp.as_user('a');
insert into invites (email, first_name, last_name, moniker, display_name) values ('late@x.com', 'Lee', 'Late', 'Tardy', 'x');
select pg_temp.eq('late joiner', (select p.display_name || '/' || n.first_name from players p join player_names n on n.player_id = p.id where p.id = '00000000-0000-0000-0000-00000000000d'), 'Tardy/Lee');
