-- The Buster challenge switch (Ty, 2026-12-30), in Admin next to the Chet and Table Talk settings.
-- Off: Buster is hidden from everyone (leaderboard, bets, chat), places no bets and says nothing, and there is no raffle, so
-- its share of the pot goes to the paid places by their own shares. Nothing is deleted, so turning it back on restores him.

alter table public.players add column if not exists is_bot boolean default false, add column if not exists bot_kind text;
alter table public.pool_settings add column if not exists buster_on boolean not null default true;

create or replace function public.buster_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select buster_on from pool_settings limit 1), true);
$$;

-- Buster's id while the challenge is off, otherwise null.
create or replace function public.hidden_player() returns uuid
language sql stable security definer set search_path = public as $$
  select id from players where bot_kind = 'buster' and not public.buster_on() limit 1;
$$;
revoke all on function public.buster_on(), public.hidden_player() from public;
grant execute on function public.buster_on(), public.hidden_player() to anon, authenticated, service_role; -- the read rules below call them

-- Restrictive rules come on top of the existing ones, and hold for commissioners too.
do $$ declare t record; begin
  for t in select * from (values
    ('players', 'id is distinct from (select public.hidden_player())'),
    ('bets', 'player_id is distinct from (select public.hidden_player())'),
    ('adjustments', 'player_id is distinct from (select public.hidden_player())'),
    ('bot_bet_log', 'player_id is distinct from (select public.hidden_player())'),
    -- His posts, and Chet's welcome lines that dare someone to beat him. (Chet's posts have no player_id.)
    ('chat_messages', '(select public.hidden_player()) is null or (player_id is distinct from (select public.hidden_player()) and not (welcome_for is not null and body ilike ''%buster%''))')
  ) v(tab, rule) loop
    -- The local tests don't have the bots' or Table Talk's tables in full.
    continue when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t.tab and column_name = split_part(t.rule, ' is distinct', 1))
      and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t.tab and column_name = 'welcome_for');
    execute format('drop policy if exists "no Buster while his challenge is off" on public.%I', t.tab);
    execute format('create policy "no Buster while his challenge is off" on public.%I as restrictive for select using (%s)', t.tab, t.rule);
  end loop;
end $$;

-- The switch changes what the places pay, so it stays put once the pool is over.
create or replace function public.guard_buster_switch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.buster_on is distinct from old.buster_on and (public.pool_over() or exists (select 1 from payouts where locked_pot is not null)) then
    raise exception 'The pool is over, so the Buster challenge can''t be switched on or off anymore.';
  end if;
  return new;
end $$;
revoke all on function public.guard_buster_switch() from public, anon, authenticated;
drop trigger if exists guard_buster_switch on public.pool_settings;
create trigger guard_buster_switch before update of buster_on on public.pool_settings
  for each row execute function public.guard_buster_switch();

-- Small edits to functions that already exist. Some (the bots, Table Talk) are only in the live database.
do $$ declare e record; f regprocedure; d text; begin
  for e in select * from (values
    ('get_standings()', true, 'from players p' || chr(10) || '  )', 'from players p' || chr(10) || '    where p.id is distinct from public.hidden_player()' || chr(10) || '  )'),
    ('under_round_minimum(int)', true, 'where not pl.disqualified', 'where pl.id is distinct from public.hidden_player() and not pl.disqualified'),
    ('apply_missed_bet_penalties(int)', true, 'where not pl.disqualified', 'where pl.id is distinct from public.hidden_player() and not pl.disqualified'),
    ('get_payouts()', true, '''raffle_winner'', p.raffle_winner,', '''buster_on'', public.buster_on(), ''raffle_winner'', p.raffle_winner,'),
    ('final_results()', true, '''raffle'', case when v_pot is not null and p.raffle > 0', '''raffle'', case when v_pot is not null and p.raffle > 0 and public.buster_on()'),
    ('buster_bet_game(int)', false, 'if me is null then', 'if me is null or not public.buster_on() then'),
    ('chat_buster_wants(boolean, text, int)', false, 'if b is null then', 'if b is null or not public.buster_on() then'),
    ('chat_poke_tick(text, boolean, boolean)', false, 'if p_who = ''buster'' and (bid is null', 'if p_who = ''buster'' and (bid is null or not public.buster_on()')
  ) v(fn, required, a, b) loop
    f := to_regprocedure('public.' || e.fn);
    if f is null then
      if e.required then raise exception '% is missing', e.fn; end if;
      continue;
    end if;
    d := pg_get_functiondef(f);
    continue when strpos(d, e.b) > 0;
    if strpos(d, e.a) = 0 then raise exception '% has changed: add the Buster switch by hand', e.fn; end if;
    execute replace(d, e.a, e.b);
  end loop;
end $$;
