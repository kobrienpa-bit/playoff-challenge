-- Payouts (Ty, 2026-12-26). Kevin sets what share of the money collected goes to 1st-4th and to the Beat Buster raffle.
-- Everyone who beats Buster is entered in the raffle; one name is drawn. Everything is written through the functions
-- below. Buster is the only one left out: the other bots count like any player, so a test round shows the real thing.
-- The rules (100% total, one draw, nothing changes once locked) hold whatever the app does.

-- People can pay before they first sign in, when there's only an invite to tick.
alter table public.invites add column paid boolean not null default false;

-- When an invited person signs in, link_invite ties the invite to the new player: carry the tick over.
create function public.invite_paid_carry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update players set paid = true where id = new.player_id and not paid;
  return null;
end $$;
create trigger invite_paid_carry after update of player_id on public.invites
  for each row when (new.paid and new.player_id is not null and old.player_id is distinct from new.player_id)
  execute function public.invite_paid_carry();

create table public.payouts (
  id boolean primary key default true check (id),
  first numeric not null, second numeric not null, third numeric not null, fourth numeric not null, raffle numeric not null,
  locked_pot numeric,                      -- set once Kevin locks: late payments then change nothing
  locked_paid int,
  raffle_winner uuid references public.players(id) on delete set null,
  raffle_at timestamptz,
  raffle_by uuid references public.players(id) on delete set null,
  raffle_by_hand boolean not null default false,
  sent text[] not null default '{}',       -- player ids, plus 'raffle'
  check (least(first, second, third, fourth, raffle) >= 0),
  check (first + second + third + fourth + raffle = 100)
);
alter table public.payouts enable row level security;
revoke all on public.payouts from public, anon, authenticated;

-- The pool is over once every game of the last round is final.
create function public.pool_over() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(bool_and(g.status = 'final'), false) from games g
   where g.round_id = (select id from rounds order by sort_order desc limit 1);
$$;

-- Who beat Buster: more money than him, or, once he's busted, not busting before he did. Same rule as buster.tsx.
create function public.raffle_entrants() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  return query
    with s as (select g.*, p.bot_kind from get_standings() g join players p on p.id = g.player_id),
         b as (select * from s where s.bot_kind = 'buster' limit 1)
    select s.player_id from s, b
     where s.player_id <> b.player_id and not s.disqualified
       and (s.bankroll > b.bankroll
            or (b.bankroll <= 0 and (s.bankroll > 0 or (b.rank is not null and s.rank <= b.rank))));
end $$;

-- What every player may see: the shares, the pot and the raffle result. Null until Kevin saves a split (commissioners
-- still get the pot). Who hasn't paid, and which winners were paid, go to commissioners only.
create function public.get_payouts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p payouts; n int; fee numeric; admin boolean := public.is_admin();
begin
  if not public.is_player() then return null; end if;
  select * into p from payouts;
  if p.id is null and not admin then return null; end if;
  select entry_fee into fee from pool_settings;
  select (select count(*) from players where paid and bot_kind is distinct from 'buster')
       + (select count(*) from invites where paid and player_id is null and email not like '%@bots.invalid') into n;
  return jsonb_build_object(
    'split', case when p.id is not null then jsonb_build_object('first', p.first, 'second', p.second, 'third', p.third, 'fourth', p.fourth, 'raffle', p.raffle) end,
    'fee', fee, 'paid', coalesce(p.locked_paid, n), 'pot', coalesce(p.locked_pot, n * fee),
    'locked', p.locked_pot is not null, 'over', pool_over(),
    'raffle_winner', p.raffle_winner, 'raffle_at', p.raffle_at, 'raffle_by_hand', coalesce(p.raffle_by_hand, false))
    || case when admin then jsonb_build_object('sent', to_jsonb(coalesce(p.sent, '{}'))) else '{}' end;
end $$;

create function public.payouts_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the commissioner can do that.'; end if;
end $$;

create function public.set_payouts(p_first numeric, p_second numeric, p_third numeric, p_fourth numeric, p_raffle numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform payouts_admin();
  if least(p_first, p_second, p_third, p_fourth, p_raffle) < 0 or p_first + p_second + p_third + p_fourth + p_raffle is distinct from 100 then
    raise exception 'The payouts have to add up to 100%%.';
  end if;
  if exists (select 1 from payouts where locked_pot is not null) then raise exception 'Payouts are locked. Unlock them first.'; end if;
  insert into payouts (first, second, third, fourth, raffle) values (p_first, p_second, p_third, p_fourth, p_raffle)
  on conflict (id) do update set first = excluded.first, second = excluded.second, third = excluded.third, fourth = excluded.fourth, raffle = excluded.raffle;
end $$;

create function public.lock_payouts(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p payouts; g jsonb;
begin
  perform payouts_admin();
  select * into p from payouts for update;
  if p.id is null then raise exception 'Save the payout split first.'; end if;
  if p_on then
    if p.locked_pot is not null then return; end if;
    if not pool_over() then raise exception 'Payouts can be locked once the Super Bowl is final.'; end if;
    g := get_payouts();
    update payouts set locked_pot = (g ->> 'pot')::numeric, locked_paid = (g ->> 'paid')::int where id;
  else
    if p.raffle_winner is not null then raise exception 'Undo the raffle before you unlock the payouts.'; end if;
    if cardinality(p.sent) > 0 then raise exception 'Someone is already marked as sent, so the payouts stay locked.'; end if;
    update payouts set locked_pot = null, locked_paid = null where id;
  end if;
end $$;

-- Draws one name at random from everyone who beat Buster, or records p_player when Kevin drew it by hand.
create function public.draw_raffle(p_player uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p payouts; w uuid;
begin
  perform payouts_admin();
  select * into p from payouts for update;
  if p.locked_pot is null then raise exception 'Lock the payouts first.'; end if;
  if p.raffle = 0 then raise exception 'There is no raffle money to draw for.'; end if;
  if p.raffle_winner is not null then raise exception 'The raffle has already been drawn.'; end if;
  if p_player is null then select e into w from raffle_entrants() e order by gen_random_uuid() limit 1;
  else select e into w from raffle_entrants() e where e = p_player; end if;
  if w is null then raise exception '%', case when p_player is null then 'Nobody beat Buster, so there is no raffle.' else 'That player didn''t beat Buster, so they aren''t in the raffle.' end; end if;
  update payouts set raffle_winner = w, raffle_at = now(), raffle_by = auth.uid(), raffle_by_hand = p_player is not null where id;
  return w;
end $$;

create function public.undo_raffle() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform payouts_admin();
  if exists (select 1 from payouts where 'raffle' = any(sent)) then raise exception 'The raffle winner is already marked as sent.'; end if;
  update payouts set raffle_winner = null, raffle_at = null, raffle_by = null, raffle_by_hand = false where id;
end $$;

-- p_key is a player id, or 'raffle' for the raffle money.
create function public.mark_payout_sent(p_key text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform payouts_admin();
  if not exists (select 1 from payouts where locked_pot is not null) then raise exception 'Lock the payouts first.'; end if;
  update payouts set sent = case when p_on then array_append(array_remove(sent, p_key), p_key) else array_remove(sent, p_key) end where id;
end $$;

revoke all on function public.invite_paid_carry(), public.pool_over(), public.raffle_entrants(), public.get_payouts(), public.payouts_admin(),
  public.set_payouts(numeric, numeric, numeric, numeric, numeric), public.lock_payouts(boolean), public.draw_raffle(uuid),
  public.undo_raffle(), public.mark_payout_sent(text, boolean) from public, anon, authenticated;
grant execute on function public.get_payouts(), public.set_payouts(numeric, numeric, numeric, numeric, numeric), public.lock_payouts(boolean),
  public.draw_raffle(uuid), public.undo_raffle(), public.mark_payout_sent(text, boolean) to authenticated;
