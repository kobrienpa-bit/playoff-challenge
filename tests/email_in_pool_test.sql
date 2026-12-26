\set ON_ERROR_STOP 1
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise notice 'FAIL %: got % want %', label, got, want; else raise notice 'ok %', label; end if; end $$;
insert into invites (email, display_name) values ('sam@x.com', 'Sam'), ('new@x.com', 'New'), ('gone@x.com', 'Gone'), ('bot-bob@bots.invalid', 'Bob');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'sam@x.com'),
  ('00000000-0000-0000-0000-00000000000b', 'gone@x.com'), ('00000000-0000-0000-0000-00000000000c', 'stranger@x.com');
delete from invites where email = 'gone@x.com';
select set_config('request.headers', '{"cf-connecting-ip":"1.1.1.1"}', false);
set role anon;
select pg_temp.eq('player', email_in_pool('sam@x.com'), true);
select pg_temp.eq('invited, never signed in', email_in_pool('new@x.com'), true);
select pg_temp.eq('capitals and spaces', email_in_pool('  New@X.com '), true);
select pg_temp.eq('player whose invite is gone', email_in_pool('gone@x.com'), true);
select pg_temp.eq('unknown', email_in_pool('nobody@x.com'), false);
select pg_temp.eq('signed up but not in the pool', email_in_pool('stranger@x.com'), false);
select pg_temp.eq('bot', email_in_pool('bot-bob@bots.invalid'), false);
select pg_temp.eq('wildcards match nothing', email_in_pool('%@x.com'), false);
select pg_temp.eq('30 tries used up', (select count(*) from generate_series(1, 22) where email_in_pool('nobody@x.com') = false), 22::bigint);
select pg_temp.eq('then no answer', email_in_pool('sam@x.com'), null::boolean);
select set_config('request.headers', '{"cf-connecting-ip":"2.2.2.2"}', false);
select pg_temp.eq('someone else still gets one', email_in_pool('sam@x.com'), true);
select pg_temp.eq('log is closed', has_table_privilege('anon', 'email_checks', 'select'), false);
reset role;
update email_checks set at = now() - interval '2 hours';
set role anon;
select set_config('request.headers', '{"cf-connecting-ip":"1.1.1.1"}', false);
select pg_temp.eq('an hour later it works again', email_in_pool('sam@x.com'), true);
