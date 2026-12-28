-- ============================================================
-- Finished games settle on their own (2026-12-27)
--
-- Scores used to be checked only while someone had Standings or the Bet log open, so games that ended
-- with nobody in the app stayed unsettled. pg_cron now calls the live-scores function every minute
-- while a released game has kicked off and isn't scored. live-scores still asks the feed at most once
-- every 45 seconds, and auto_finalize_from_feed still waits for a final to stand for ten minutes.
-- ============================================================

-- Games to check now. Left out: a game whose final a commissioner undid (auto_score = false), and
-- anything that kicked off more than 36 hours ago, which is as far back as live-scores looks.
create or replace function public.score_due() returns setof public.games
language sql stable security definer set search_path = public as $$
  select g.* from games g
   where g.status in ('open', 'locked') and g.auto_score
     and g.kickoff <= now() and g.kickoff > now() - interval '36 hours';
$$;

create or replace function public.score_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.score_due()) then
    perform net.http_post(
      url := 'https://wuxdrehivcrcdsyenawl.supabase.co/functions/v1/live-scores',
      body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 30000);
  end if;
end $$;

revoke all on function public.score_due(), public.score_tick() from public, anon, authenticated;

-- Every minute. (Scheduling a name that exists replaces it.)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('score-tick', '* * * * *', 'select public.score_tick()');
  end if;
end $$;
