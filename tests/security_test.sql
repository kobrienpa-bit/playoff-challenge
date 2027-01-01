-- 0012: invited-only accounts, Chet call cap, alert addresses, no TRUNCATE.
insert into invites (email, display_name) values ('pat@x.com', 'Pat');
do $$ begin create role supabase_auth_admin login superuser; exception when duplicate_object then null; end $$;
set session authorization supabase_auth_admin;
do $$ begin
  insert into auth.users (email) values ('stranger@x.com');
  raise notice 'FAIL: a stranger got an account';
exception when raise_exception then raise notice 'ok: stranger refused'; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'Pat@x.com');
reset session authorization;
select case when exists (select 1 from players where display_name = 'Pat') then 'ok: invited player in' else 'FAIL: invited player missing' end;

alter table chat_messages add column if not exists kind text, add column if not exists player_id uuid, add column if not exists body text,
  add column if not exists calls_chet boolean default false, add column if not exists calls_buster boolean default false,
  add column if not exists created_at timestamptz default now();
insert into chat_messages (id, kind, player_id, calls_chet) select g, 'player', '00000000-0000-0000-0000-00000000000a', true from generate_series(1, 30) g;
do $$ begin
  insert into chat_messages (id, kind, player_id, calls_chet) values (31, 'player', '00000000-0000-0000-0000-00000000000a', true);
  raise notice 'FAIL: 31st call went through';
exception when raise_exception then raise notice 'ok: 31st call refused'; end $$;
insert into chat_messages (id, kind, player_id, calls_chet) values (32, 'player', '00000000-0000-0000-0000-00000000000a', false);

insert into push_subscriptions (player_id, endpoint, p256dh, auth) select '00000000-0000-0000-0000-00000000000a', e, 'k', 'a'
  from unnest(array['https://fcm.googleapis.com/fcm/send/1', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) e;
do $$ declare e text; begin
  foreach e in array array['https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com@evil.example/x'] loop
    begin
      insert into push_subscriptions (player_id, endpoint, p256dh, auth) values ('00000000-0000-0000-0000-00000000000a', e, 'k', 'a');
      raise notice 'FAIL: % accepted', e;
    exception when raise_exception then raise notice 'ok: % refused', e; end;
  end loop;
end $$;
select case when count(*) = 0 then 'ok: nobody can truncate' else 'FAIL: truncate still granted' end
  from information_schema.table_privileges where table_schema = 'public' and privilege_type = 'TRUNCATE' and grantee in ('anon', 'authenticated');
