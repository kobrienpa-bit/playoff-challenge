-- Real name on tap (Ty, 2026-12-26). Other players see monikers everywhere, and can tap a player on Standings or
-- in Table Talk to see who it is. player_names itself stays closed: this hands out one name at a time, only to
-- signed-in players. Null when there's nothing to add: no moniker (the real name already shows) or no real name on file.
create or replace function public.real_name(p_player uuid) returns text
language sql stable security definer set search_path = public as $$
  select nullif(concat_ws(' ', n.first_name, n.last_name), '') from player_names n
   where n.player_id = p_player and n.moniker is not null and public.is_player();
$$;
revoke all on function public.real_name(uuid) from public, anon;
grant execute on function public.real_name(uuid) to authenticated;
