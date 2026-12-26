-- Real name on tap, and first name + last initial for players without a moniker (Ty, 2026-12-26).
-- players.display_name, the name everybody sees, is now the moniker, else "Chris S". No period after the initial,
-- so Chet can still spot the name as a word in chat.

-- The short name for someone without a moniker. If another player without one has the same first name and initial,
-- both get as much of the last name as it takes to tell them apart: "Chris Sc" and "Chris Sm".
create or replace function public.short_name(p_player uuid, p_first text, p_last text) returns text
language plpgsql stable security definer set search_path = public as $$
declare n int := 1;
begin
  if p_first is null or p_last is null then return coalesce(p_first, p_last); end if;
  while n < length(p_last) and exists (
    select 1 from player_names o
     where o.player_id <> p_player and o.moniker is null and lower(o.first_name) = lower(p_first)
       and lower(left(o.last_name, n)) = lower(left(p_last, n)) and lower(o.last_name) <> lower(p_last)) loop
    n := n + 1;
  end loop;
  return p_first || ' ' || btrim(left(p_last, n));
end $$;

-- Also refreshes players with the same first name, whose short name may have to grow or can shrink again.
create or replace function public.player_names_show() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update players p set display_name = s.shown
    from (select n.player_id, coalesce(n.moniker, short_name(n.player_id, n.first_name, n.last_name)) as shown
            from player_names n
           where n.player_id = new.player_id
              or (n.moniker is null and lower(n.first_name) in (lower(new.first_name), lower(old.first_name)))) s
   where p.id = s.player_id and p.display_name is distinct from s.shown;
  return new;
end $$;

-- Other players see short names and monikers everywhere, and can tap a player on Standings or in Table Talk to see
-- who it is. player_names itself stays closed: this hands out one name at a time, only to signed-in players.
-- Null when there's nothing to add: no real name on file, or it's already what everyone sees.
create or replace function public.real_name(p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select nullif(nullif(concat_ws(' ', n.first_name, n.last_name), ''), p.display_name)
    from player_names n join players p on p.id = n.player_id
   where n.player_id = p_player and public.is_player();
$$;

revoke all on function public.short_name(uuid, text, text), public.player_names_show(), public.real_name(uuid) from public, anon, authenticated;
grant execute on function public.real_name(uuid) to authenticated;

-- Anyone already without a moniker gets the short name.
update public.player_names set moniker = null where moniker is null;
