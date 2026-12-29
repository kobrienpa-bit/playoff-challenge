-- ============================================================
-- Chet talks about round penalties in Table Talk (Ty, 2026-12-29)
--
--   warn     an hour before a round's last open game locks, Chet names every player still under the round
--            minimum. Checked once per round, and again only if a later game opens (2+ hours later).
--   charged  when a commissioner charges a round's penalties, Chet announces who got hit. Charging the same
--            round again only announces players who weren't already charged. Charging itself stays manual.
--
-- The chet-chat edge function writes the words ({notice: id}). If it doesn't answer within 3 minutes the plain
-- text below is posted instead, so a warning is never lost.
--
-- Sealed rule: the warning says only WHO is under the minimum. What they have in so far is never passed on.
-- Robots are left out of the warning because they bet in the last 12 minutes; charges include them.
-- ============================================================

-- Server only (no policies).
create table if not exists public.penalty_notices (
  id         bigserial primary key,
  round_id   int not null references public.rounds on delete cascade,
  kind       text not null check (kind in ('warn', 'charged')),
  hits       jsonb not null default '[]',  -- [{player_id, amount}]; amount null = disqualified (or a warning)
  kickoff    timestamptz,                  -- warn: when the round's last open game locks
  state      text not null default 'wait' check (state in ('wait', 'working', 'done', 'skip', 'none')), -- none = nobody at risk
  chat_id    bigint references public.chat_messages on delete set null,
  created_at timestamptz not null default now()
);
alter table public.penalty_notices enable row level security;
revoke all on public.penalty_notices from anon, authenticated;

-- Who would be charged if the round ended now: the same test as apply_missed_bet_penalties.
create or replace function public.under_round_minimum(p_round int) returns setof public.players
language sql stable security definer set search_path = public as $$
  select pl.* from players pl join rounds r on r.id = p_round
   where not pl.disqualified and (r.missed_penalty > 0 or r.disqualify_on_miss)
     and public.settled_bankroll(pl.id) > 0
     and not exists (select 1 from bets b join games g on g.id = b.game_id
                     where b.player_id = pl.id and g.round_id = p_round and b.result <> 'void' and b.all_in)
     and coalesce((select sum(b.amount) from bets b join games g on g.id = b.game_id
                   where b.player_id = pl.id and g.round_id = p_round and b.result <> 'void'), 0) < r.min_bet
   order by pl.display_name;
$$;

create or replace function public.penalty_wake(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/chet-chat',
    body := jsonb_build_object('notice', p_id),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000);
end $$;

-- Chet's words if the edge function can't write them.
create or replace function public.penalty_plain_text(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare n penalty_notices; r rounds; names text; cost text;
begin
  select * into n from penalty_notices where id = p_id;
  select * into r from rounds where id = n.round_id;
  if n.kind = 'warn' then
    select string_agg(p.display_name, ', ' order by p.display_name) into names
      from jsonb_array_elements(n.hits) h join players p on p.id = (h->>'player_id')::uuid;
    cost := case when r.disqualify_on_miss then 'you''re disqualified' else 'it costs you ' || public.push_money(r.missed_penalty) end;
    return 'Last call for the ' || r.name || '. Still under the ' || public.push_money(r.min_bet) || ' round minimum: ' || names
      || '. Get it in before ' || public.push_when(n.kickoff) || ' or ' || cost || '.';
  end if;
  select string_agg(p.display_name || case when h->>'amount' is null then ' (disqualified)' else ' (-' || public.push_money((h->>'amount')::numeric) || ')' end,
                    ', ' order by p.display_name) into names
    from jsonb_array_elements(n.hits) h join players p on p.id = (h->>'player_id')::uuid;
  return 'Penalties are in for the ' || r.name || '. Under the ' || public.push_money(r.min_bet) || ' round minimum: ' || names || '.';
end $$;

create or replace function public.chat_penalty_claim(p_id bigint) returns setof public.penalty_notices
language sql security definer set search_path = public as $$
  update penalty_notices set state = 'working'
   where id = p_id and state = 'wait' and created_at > now() - interval '10 minutes'
  returning *;
$$;

-- Posts the notice once. No text = the plain wording; p_skip = post nothing (Chet is off, or a dry run).
create or replace function public.chat_penalty_post(p_id bigint, p_body text, p_skip boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare n penalty_notices; new_id bigint; ids uuid[];
begin
  select * into n from penalty_notices where id = p_id and state in ('wait', 'working') for update;
  if n.id is null then return null; end if;
  if p_skip then update penalty_notices set state = 'skip' where id = p_id; return null; end if;
  select coalesce(array_agg(p.id), '{}') into ids from jsonb_array_elements(n.hits) h join players p on p.id = (h->>'player_id')::uuid
   where not coalesce(p.is_bot, false);
  insert into chat_messages (kind, body, mentions)
  values ('chet', left(coalesce(nullif(btrim(p_body), ''), public.penalty_plain_text(p_id)), 1000), ids) returning id into new_id;
  update penalty_notices set state = 'done', chat_id = new_id where id = p_id;
  insert into push_events (kind, player_id, chat_id, dedupe)
  select 'mention', x, new_id, 'mention:' || new_id || ':' || x from unnest(ids) x
  on conflict do nothing;
  return new_id;
end $$;

-- Every minute (pg_cron job penalty-tick).
create or replace function public.penalty_tick() returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_hits jsonb; v_id bigint; s record;
begin
  -- The edge function never answered: post the plain wording. (A warning is no use once the game has locked.)
  for s in select id, kind, kickoff from penalty_notices
            where state in ('wait', 'working') and created_at < now() - interval '3 minutes' loop
    perform public.chat_penalty_post(s.id, null, s.kind = 'warn' and s.kickoff <= now());
  end loop;

  if not public.chat_chet_wants(false, 'system') then return; end if;
  for r in
    select g.round_id, max(g.kickoff) as last_lock from games g
     where g.status = 'open' and g.kickoff > now() group by g.round_id
    having max(g.kickoff) <= now() + interval '60 minutes' and max(g.kickoff) > now() + interval '5 minutes'
  loop
    if exists (select 1 from penalty_notices n where n.round_id = r.round_id and n.kind = 'warn' and n.state <> 'skip'
               and n.kickoff > r.last_lock - interval '2 hours') then continue; end if;
    select coalesce(jsonb_agg(jsonb_build_object('player_id', u.id)), '[]') into v_hits
      from public.under_round_minimum(r.round_id) u where not coalesce(u.is_bot, false);
    insert into penalty_notices (round_id, kind, hits, kickoff, state)
    values (r.round_id, 'warn', v_hits, r.last_lock, case when v_hits = '[]' then 'none' else 'wait' end) returning id into v_id;
    if v_hits <> '[]' then perform public.penalty_wake(v_id); end if;
  end loop;
end $$;

-- Queue the "who got hit" post. A chat problem must never stop the charge itself.
create or replace function public.penalty_announce(p_round int, p_hits jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_hits = '[]' or not public.chat_chet_wants(false, 'system') then return; end if;
  insert into penalty_notices (round_id, kind, hits) values (p_round, 'charged', p_hits) returning id into v_id;
  perform public.penalty_wake(v_id);
exception when others then
  raise warning 'penalty_announce: %', sqlerrm;
end $$;

-- As before, plus the announcement.
create or replace function public.apply_missed_bet_penalties(p_round int)
returns table (player_name text, outcome text)
language plpgsql security definer set search_path = public as $$
declare r rounds; p record; bank numeric; pen numeric; already uuid[]; hits jsonb := '[]';
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
  perform public.guard_penalties(p_round);
  select * into r from rounds where id = p_round;
  if not found then raise exception 'Round not found.'; end if;

  -- Charged before: Chet has already had his say about them.
  select coalesce(array_agg(a.player_id), '{}') into already from adjustments a where a.round_id = p_round and a.kind = 'penalty';
  delete from adjustments where round_id = p_round and kind = 'penalty';

  for p in
    select pl.* from players pl
    where not pl.disqualified
      and not exists (select 1 from bets b join games g on g.id = b.game_id
                      where b.player_id = pl.id and g.round_id = p_round and b.result <> 'void' and b.all_in)
      and coalesce((select sum(b.amount) from bets b join games g on g.id = b.game_id
                    where b.player_id = pl.id and g.round_id = p_round and b.result <> 'void'), 0) < r.min_bet
    order by pl.display_name
  loop
    bank := public.settled_bankroll(p.id);
    if bank <= 0 then continue; end if;
    if r.disqualify_on_miss then
      update players set disqualified = true where id = p.id;
      hits := hits || jsonb_build_object('player_id', p.id, 'amount', null);
      player_name := p.display_name; outcome := 'disqualified'; return next;
    elsif r.missed_penalty > 0 then
      pen := least(r.missed_penalty, bank);
      insert into adjustments (player_id, round_id, kind, amount, reason)
      values (p.id, p_round, 'penalty', -pen, 'Under the round minimum: ' || r.name);
      if not p.id = any(already) then hits := hits || jsonb_build_object('player_id', p.id, 'amount', pen); end if;
      player_name := p.display_name; outcome := '-$' || to_char(pen, 'FM999999990.00'); return next;
    end if;
  end loop;
  perform public.penalty_announce(p_round, hits);
end $$;

revoke all on function public.under_round_minimum(int), public.penalty_wake(bigint), public.penalty_plain_text(bigint),
  public.chat_penalty_claim(bigint), public.chat_penalty_post(bigint, text, boolean), public.penalty_tick(),
  public.penalty_announce(int, jsonb) from public, anon, authenticated;
grant execute on function public.chat_penalty_claim(bigint), public.chat_penalty_post(bigint, text, boolean) to service_role;
-- Chet explains bankrolls from bets plus penalties and adjustments, which every player can already read.
grant select on public.adjustments to service_role;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('penalty-tick', '* * * * *', 'select public.penalty_tick()');
  end if;
end $$;
