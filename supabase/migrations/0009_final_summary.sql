-- ============================================================
-- Chet's final summary: who won the pool and what they get (Ty, 2026-12-30)
--
-- final_tick runs every minute. Once every game of the last round is final it works out the winners, waits 3 minutes
-- in case a score is corrected, then has Chet post them in Table Talk and sends the "final" phone alert.
--   * It waits while anyone is still under the last round's minimum (Super Bowl = disqualified), because charging
--     that can change who won. Locking the payouts in Admin also lets it go ahead.
--   * If the winners change after the post (a corrected score, a late disqualification), a corrected one goes out.
--   * When the Beat Buster raffle is drawn later, Chet announces that too, 2 minutes after the draw.
--
-- The chet-chat edge function writes only the words ({final: id}); places and money are added here, so they can't be
-- wrong. No answer in 3 minutes = plain wording. With Chet off, only the phone alert goes out.
-- ============================================================

-- Server only (no policies).
create table if not exists public.final_notices (
  id         bigserial primary key,
  kind       text not null check (kind in ('winners', 'raffle')),
  sig        text not null,               -- what it announces; a new one is made only when this changes
  facts      jsonb not null,
  state      text not null default 'hold' check (state in ('hold', 'wait', 'working', 'done', 'skip', 'preview')), -- skip = superseded; preview = write it, post nothing
  chat_id    bigint references public.chat_messages on delete set null,
  created_at timestamptz not null default now(),
  woken_at   timestamptz
);
alter table public.final_notices enable row level security;
revoke all on public.final_notices from anon, authenticated;

create or replace function public.place_text(n bigint) returns text language sql immutable as $$
  select n || case when n % 100 in (11, 12, 13) then 'th' when n % 10 = 1 then 'st' when n % 10 = 2 then 'nd' when n % 10 = 3 then 'rd' else 'th' end $$;

create or replace function public.cash_text(n numeric) returns text language sql immutable as $$
  select '$' || case when n = trunc(n) then to_char(n, 'FM999,999,990') else to_char(n, 'FM999,999,990.00') end $$;

-- Final places and money, with the same rules as src/payouts.tsx: Buster can't win and the next player moves up, tied
-- players split the places they cover, and a raffle nobody is in goes to the paid places. Null until the pool is over.
create or replace function public.final_results() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p payouts; v_pot numeric; a numeric[] := '{0,0,0,0}'; v_raffle numeric := 0; v_shares numeric; v_in int; v_places jsonb; b record; v_rolled boolean := false; i int;
begin
  if not public.pool_over() then return null; end if;
  -- get_standings answers players and the server only; the every-minute job is neither.
  if auth.role() is distinct from 'service_role' then perform set_config('request.jwt.claim.role', 'service_role', true); end if;
  select * into p from payouts;
  if p.id is not null then
    v_pot := coalesce(p.locked_pot, (select entry_fee from pool_settings limit 1) *
      ((select count(*) from players where paid and bot_kind is distinct from 'buster')
       + (select count(*) from invites where paid and player_id is null and email not like '%@bots.invalid')));
  end if;
  select count(*) into v_in from public.raffle_entrants();
  if v_pot is not null then
    a := array[p.first, p.second, p.third, p.fourth];
    v_shares := p.first + p.second + p.third + p.fourth;
    v_rolled := p.raffle > 0 and v_in = 0;
    if v_rolled and v_shares = 0 then a := '{100,0,0,0}'; v_shares := 100; end if;
    v_raffle := case when v_rolled then 0 else floor(v_pot * p.raffle / 100) end;
    for i in 1..4 loop a[i] := floor(v_pot * a[i] / case when v_rolled then v_shares else 100 end); end loop;
    -- Leftover dollars go to the best paid place.
    for i in 1..4 loop
      if a[i] > 0 then a[i] := a[i] + v_pot - v_raffle - (a[1] + a[2] + a[3] + a[4]); exit; end if;
    end loop;
  end if;
  select s.rank as place, s.bankroll into b from public.get_standings() s join players pl on pl.id = s.player_id where pl.bot_kind = 'buster' and s.rank is not null limit 1;

  with r as (select s.player_id, s.display_name, s.bankroll, s.record, rank() over (order by s.rank) as place, count(*) over (partition by s.rank) as n
               from public.get_standings() s join players pl on pl.id = s.player_id
              where s.rank is not null and pl.bot_kind is distinct from 'buster'),
       w as (select r.*, trim_scale(floor((select coalesce(sum(a[k::int]), 0) from generate_series(r.place, least(r.place + r.n - 1, 4)) k) * 100 / r.n) / 100) as prize from r where r.place <= 4)
  select jsonb_agg(jsonb_build_object('player_id', player_id, 'name', display_name, 'place', place, 'tied', n > 1, 'bankroll', bankroll, 'record', record, 'prize', prize) order by place, display_name)
    into v_places from w
   -- Paid places, or the top three when no split was saved. The champion always shows.
   where (prize > 0 or place = 1 or (v_pot is null and place <= 3))
     and (select count(distinct r.place) > 1 or count(*) = 1 from r);
  return jsonb_build_object('places', coalesce(v_places, '[]'), 'pot', v_pot,
    'buster', case when b.place is not null then jsonb_build_object('place', b.place, 'bankroll', b.bankroll) end,
    'raffle', case when v_pot is not null and p.raffle > 0 then jsonb_build_object('amount', v_raffle, 'entered', v_in, 'nobody_beat_buster', v_rolled,
      'winner_id', p.raffle_winner, 'winner', (select display_name from players where id = p.raffle_winner)) end);
end $$;

create or replace function public.final_sig(f jsonb) returns text
language sql stable security definer set search_path = public as $$
  select md5((select coalesce(string_agg(g.id::text, ',' order by g.id), '') from games g where g.round_id = (select id from rounds order by sort_order desc limit 1))
    || '|' || coalesce((select string_agg((x->>'place') || ':' || (x->>'player_id'), ',' order by (x->>'place')::int, x->>'player_id') from jsonb_array_elements(f->'places') x), '')) $$;

-- The whole post: a heading, the words (Chet's, or plain ones) and the results.
create or replace function public.final_text(p_id bigint, p_words text) returns text
language plpgsql stable security definer set search_path = public as $$
declare n final_notices; f jsonb; v_list text; v_head text; v_words text := nullif(btrim(p_words), ''); champ text;
begin
  select * into n from final_notices where id = p_id;
  f := n.facts;
  if n.kind = 'raffle' then
    v_head := E'\U0001F39F BEAT BUSTER RAFFLE';
    v_list := (f->>'winner') || ' wins ' || public.cash_text((f->>'amount')::numeric) || '.';
    return v_head || E'\n\n' || coalesce(left(v_words, 800) || E'\n\n', '') || v_list;
  end if;
  v_head := E'\U0001F3C6 ' || case when (f->>'correction')::boolean then 'CORRECTED FINAL RESULTS' else 'FINAL RESULTS' end;
  select string_agg(line, E'\n' order by place) into v_list from (
    select (x->>'place')::int as place, case when bool_or((x->>'tied')::boolean) then 'T' else '' end || public.place_text((x->>'place')::bigint) || ': '
        || string_agg(x->>'name', ', ' order by x->>'name') || ', ' || public.cash_text(max((x->>'bankroll')::numeric))
        || case when max((x->>'prize')::numeric) > 0 then ', wins ' || public.cash_text(max((x->>'prize')::numeric)) || case when count(*) > 1 then ' each' else '' end else '' end as line
      from jsonb_array_elements(f->'places') x group by x->>'place') q;
  if jsonb_typeof(f->'raffle') = 'object' then
    v_list := v_list || E'\nRaffle: ' || case
      when (f->'raffle'->>'nobody_beat_buster')::boolean then 'nobody beat Buster, so that money went to the paid places'
      when f->'raffle'->>'winner' is not null then (f->'raffle'->>'winner') || ' wins ' || public.cash_text((f->'raffle'->>'amount')::numeric)
      else public.cash_text((f->'raffle'->>'amount')::numeric) || ', ' || (f->'raffle'->>'entered') || ' in the hat, not drawn yet' end;
  end if;
  if v_words is null then
    select string_agg(x->>'name', ' and ' order by x->>'name') into champ from jsonb_array_elements(f->'places') x where (x->>'place')::int = 1;
    v_words := 'The pool is over. ' || champ || case when (f->'places'->0->>'tied')::boolean then ' share the win. Well played.' else ' wins it. Well played.' end;
  end if;
  return left(v_head || E'\n\n' || left(v_words, greatest(100, 996 - length(v_head) - length(v_list))) || E'\n\n' || v_list, 1000);
end $$;

create or replace function public.chat_final_claim(p_id bigint) returns setof public.final_notices
language sql security definer set search_path = public as $$
  update final_notices n set state = case when n.state = 'preview' then 'skip' else 'working' end
    from (select id, state from final_notices where id = p_id and state in ('wait', 'preview') for update) old
   where n.id = old.id
  returning n.id, n.kind, n.sig, n.facts, old.state, n.chat_id, n.created_at, n.woken_at;
$$;

-- Posts it once and queues the phone alert. No words = plain wording.
create or replace function public.chat_final_post(p_id bigint, p_body text) returns bigint
language plpgsql security definer set search_path = public as $$
declare n final_notices; new_id bigint;
begin
  select * into n from final_notices where id = p_id and state in ('wait', 'working') for update;
  if n.id is null then return null; end if;
  if public.chat_chet_wants(true, 'system') then
    insert into chat_messages (kind, body) values ('chet', public.final_text(p_id, p_body)) returning id into new_id;
  end if;
  update final_notices set state = 'done', chat_id = new_id where id = p_id;
  insert into push_events (kind, chat_id, dedupe) values ('final', new_id, 'final:' || p_id) on conflict do nothing;
  return new_id;
end $$;

create or replace function public.final_wake(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update final_notices set state = 'wait', woken_at = now() where id = p_id;
  if not public.chat_chet_wants(true, 'system') then perform public.chat_final_post(p_id, null); return; end if;
  perform net.http_post(
    url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/chet-chat',
    body := jsonb_build_object('final', p_id),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000);
end $$;

-- Every minute (pg_cron job final-tick).
create or replace function public.final_tick() returns void
language plpgsql security definer set search_path = public as $$
declare v_last int; f jsonb; v_sig text; cur final_notices; p payouts; s record;
begin
  -- The edge function never answered: post the plain wording.
  for s in select id from final_notices where state in ('wait', 'working') and woken_at < now() - interval '3 minutes' loop
    perform public.chat_final_post(s.id, null);
  end loop;

  select id into v_last from rounds order by sort_order desc limit 1;
  select * into p from payouts;
  if not public.pool_over() or (p.locked_pot is null and exists (select 1 from public.under_round_minimum(v_last))) then
    update final_notices set state = 'skip' where state = 'hold';
    return;
  end if;
  f := public.final_results();
  if jsonb_array_length(f->'places') = 0 then return; end if;
  v_sig := public.final_sig(f);
  select * into cur from final_notices where kind = 'winners' and state not in ('skip', 'preview') order by id desc limit 1;
  if cur.id is null or cur.sig <> v_sig then
    update final_notices set state = 'skip' where kind = 'winners' and state = 'hold';
    insert into final_notices (kind, sig, facts) values ('winners', v_sig, f);
    return;
  end if;
  if cur.state = 'hold' then
    if cur.created_at <= now() - interval '3 minutes' then
      update final_notices set facts = f || jsonb_build_object('correction', exists (
        select 1 from final_notices x where x.kind = 'winners' and x.state = 'done' and x.created_at > now() - interval '14 days')) where id = cur.id;
      perform public.final_wake(cur.id);
    end if;
    return;
  end if;
  if cur.state <> 'done' then return; end if;

  -- The raffle, once drawn, unless the winners post already had it.
  update final_notices set state = 'skip' where kind = 'raffle' and state = 'hold' and sig is distinct from p.raffle_winner || '@' || p.raffle_at;
  if p.raffle_winner is null or cur.facts->'raffle'->>'winner_id' = p.raffle_winner::text then return; end if;
  select * into cur from final_notices where kind = 'raffle' and sig = p.raffle_winner || '@' || p.raffle_at and state not in ('skip', 'preview') order by id desc limit 1;
  if cur.id is null then
    insert into final_notices (kind, sig, facts) values ('raffle', p.raffle_winner || '@' || p.raffle_at, f->'raffle');
  elsif cur.state = 'hold' and cur.created_at <= now() - interval '2 minutes' then
    perform public.final_wake(cur.id);
  end if;
end $$;

-- Part of push_claim: the "final" phone alert. It used to go out the moment the last game settled, before anyone was
-- disqualified, and left out the prize money.
create or replace function public.push_final_results(p_events bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare e record; n final_notices; f jsonb; v_title text; v_top text;
begin
  for e in select * from push_events where id = any(p_events) and kind = 'final' loop
    select * into n from final_notices where 'final:' || id = e.dedupe;
    continue when n.id is null;
    f := n.facts;
    if n.kind = 'raffle' then
      insert into push_msgs select w.id, 'final', 'Beat Buster raffle: ' || (f->>'winner'),
        case when w.id::text = f->>'winner_id' then 'You win ' else (f->>'winner') || ' wins ' end || public.cash_text((f->>'amount')::numeric) || '.',
        case when n.chat_id is null then '/#/rules' else '/#/chat' end, 'final' from push_who w;
      continue;
    end if;
    select string_agg(x->>'name', ' and ' order by x->>'name') into v_top from jsonb_array_elements(f->'places') x where (x->>'place')::int = 1;
    v_title := case when (f->>'correction')::boolean then 'Corrected results: ' else 'The pool is over: ' end || v_top || case when (f->'places'->0->>'tied')::boolean then ' win' else ' wins' end;
    insert into push_msgs
      select w.id, 'final', v_title,
        (select string_agg(public.place_text((x->>'place')::bigint) || ' ' || (x->>'name') || case when (x->>'prize')::numeric > 0 then ' (wins ' || public.cash_text((x->>'prize')::numeric) || ')' else '' end,
                           ', ' order by (x->>'place')::int, x->>'name') from jsonb_array_elements(f->'places') x)
          || coalesce('. You finished ' || case when me.n > 1 then 'tied for ' else '' end || public.place_text(me.place) || ' with ' || public.cash_text(me.bankroll) || '.', '.'),
        case when n.chat_id is null then '/#/standings' else '/#/chat' end, 'final'
        from push_who w
        left join (select s.player_id, s.bankroll, rank() over (order by s.rank) as place, count(*) over (partition by s.rank) as n
                     from public.get_standings() s join players pl on pl.id = s.player_id
                    where s.rank is not null and pl.bot_kind is distinct from 'buster') me on me.player_id = w.id;
  end loop;
end $$;

do $$ declare d text; i int; j int;
begin
  d := pg_get_functiondef('public.push_claim()'::regprocedure);
  if d !~ 'push_final_results' then
    i := strpos(d, E'  if exists (select 1 from push_events where id = any(ev_ids) and kind = ''final'') then\n');
    j := strpos(substr(d, i), E'\n  end if;\n');
    if i = 0 or j = 0 then raise exception 'push_claim has changed: add push_final_results by hand'; end if;
    execute left(d, i - 1) || '  perform public.push_final_results(ev_ids);' || substr(d, i + j + length(E'\n  end if;') - 1);
  end if;
  -- final_tick queues the final alert now, not the last game's settling.
  d := pg_get_functiondef('public.push_on_game()'::regprocedure);
  if d ~ 'final:pool' then
    i := strpos(d, E'    if (select r.sort_order from rounds r where r.id = new.round_id)');
    j := strpos(substr(d, i), E'\n    end if;\n');
    if i = 0 or j = 0 then raise exception 'push_on_game has changed: take the final alert out by hand'; end if;
    execute left(d, i - 1) || substr(d, i + j + length(E'\n    end if;\n') - 1);
  end if;
end $$;

revoke all on function public.final_results(), public.final_sig(jsonb), public.final_text(bigint, text), public.chat_final_claim(bigint),
  public.chat_final_post(bigint, text), public.final_wake(bigint), public.final_tick(), public.push_final_results(bigint[]) from public, anon, authenticated;
grant execute on function public.final_results(), public.chat_final_claim(bigint), public.chat_final_post(bigint, text) to service_role;

-- A pool that is already over when this goes live is marked as announced, so nothing goes out by itself.
do $$ declare f jsonb := public.final_results();
begin
  if f is not null and jsonb_array_length(f->'places') > 0 and not exists (select 1 from final_notices) then
    insert into final_notices (kind, sig, facts, state) values ('winners', public.final_sig(f), f, 'done');
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('final-tick', '* * * * *', 'select public.final_tick()');
  end if;
end $$;
