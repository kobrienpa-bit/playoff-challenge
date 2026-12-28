// Live scores for the games in progress, shown on the Standings page.
//
// Source: ESPN's public scoreboard feed (unofficial, no key). It is only ever called from here,
// at most once every 45 seconds for the whole pool, and only while a pool game is in progress.
// While a game is playing the scores are for display only. Once the feed has shown the same final
// score for ten minutes, the database scores the game and settles its bets (auto_finalize_from_feed).
// A commissioner can still correct that score afterwards.
//
// Called by the app while someone is watching, and every minute by the database (score_tick) while a game
// is unsettled. The database sends no sign-in, so deploy this with verify_jwt off. It takes no input and
// only returns public scores.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const FEEDS = [
  'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
  'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80',
]
const MIN_GAP_MS = 45_000

type Game = { id: number; away_team: string; home_team: string; kickoff: string; status: string }
type Side = { names: string[]; score: number }
type Event = { id: string; start: number; state: string; final: boolean; detail: string; sides: Side[] }
export type Score = { game_id: number; away_score: number; home_score: number; state: string; detail: string; source_id: string; updated_at: string }

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** The feed's date for a kickoff: the calendar day in US Eastern time, as YYYYMMDD. */
export function feedDate(iso: string) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
  return p.replaceAll('-', '')
}

// deno-lint-ignore no-explicit-any
export function parseEvents(body: any): Event[] {
  const out: Event[] = []
  for (const e of body?.events ?? []) {
    const c = e?.competitions?.[0]
    const sides: Side[] = (c?.competitors ?? []).map((x: any) => ({
      names: [x?.team?.displayName, x?.team?.shortDisplayName, x?.team?.name, x?.team?.location, x?.team?.abbreviation].map(norm).filter(Boolean),
      score: Number.parseInt(String(x?.score ?? '0'), 10) || 0,
    }))
    if (sides.length !== 2) continue
    const t = e?.status?.type ?? c?.status?.type ?? {}
    out.push({ id: String(e.id), start: new Date(e.date).getTime(), state: String(t.state ?? ''), final: t.completed === true, detail: String(t.shortDetail ?? t.description ?? ''), sides })
  }
  return out
}

/** Does the pool's team name (whatever the commissioner typed) mean this feed team? */
export function sameTeam(typed: string, side: Side) {
  const t = norm(typed)
  if (!t) return false
  // "Eagles", "Philadelphia Eagles", "PHI" and "Philadelphia" all count; so does a full name that contains the typed one.
  return side.names.includes(t) || (t.length >= 4 && side.names[0]?.includes(t)) || (side.names[0]?.length >= 4 && t.includes(side.names[0]))
}

/** The feed event for a pool game: both teams match (either way round) and it starts within a day of the pool's kickoff. */
export function matchEvent(g: Game, events: Event[]) {
  const k = new Date(g.kickoff).getTime()
  for (const e of events) {
    if (Math.abs(e.start - k) > 26 * 3600_000) continue
    const [a, b] = e.sides
    if (sameTeam(g.away_team, a) && sameTeam(g.home_team, b)) return { e, away: a.score, home: b.score }
    if (sameTeam(g.away_team, b) && sameTeam(g.home_team, a)) return { e, away: b.score, home: a.score }
  }
  return null
}

async function fetchFeed(url: string, date: string): Promise<Event[]> {
  const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}dates=${date}`, {
    headers: { accept: 'application/json', 'user-agent': 'playoff-pool-scores/1.0' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`feed ${res.status}`)
  return parseEvents(await res.json())
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const now = Date.now()
    const { data: all, error } = await db.from('games').select('id, away_team, home_team, kickoff, status').in('status', ['open', 'locked'])
    if (error) throw error
    // Kicked off and not scored yet. A day and a half, so a final still gets picked up if nobody opened the app that night.
    const live = ((all ?? []) as Game[]).filter((g) => {
      const k = new Date(g.kickoff).getTime()
      return now >= k && now - k < 36 * 3600_000
    })
    const read = async () => {
      const ids = live.map((g) => g.id)
      const { data } = ids.length ? await db.from('live_scores').select('*').in('game_id', ids) : { data: [] }
      return (data ?? []) as Score[]
    }
    if (!live.length) return json({ scores: [], checked_at: null })

    // One fetch for everybody: only the request that moves the clock forward calls the feed.
    const { data: claimed } = await db.from('live_score_checks').update({ checked_at: new Date(now).toISOString() })
      .eq('id', true).lt('checked_at', new Date(now - MIN_GAP_MS).toISOString()).select('checked_at')
    if (!claimed?.length) {
      const { data: c } = await db.from('live_score_checks').select('checked_at, ok').eq('id', true).maybeSingle()
      return json({ scores: await read(), checked_at: c?.checked_at ?? null, ok: c?.ok ?? null })
    }

    let ok = true
    const left = new Map(live.map((g) => [g.id, g]))
    const rows: Score[] = []
    const dates = [...new Set(live.map((g) => feedDate(g.kickoff)))]
    for (const url of FEEDS) {
      if (!left.size) break // every game found, so the college feed isn't needed
      for (const d of dates) {
        try {
          const events = await fetchFeed(url, d)
          for (const g of [...left.values()]) {
            const m = matchEvent(g, events)
            // 'post' without 'completed' is a postponed or cancelled game, not a final score.
            if (!m || m.e.state === 'pre' || (m.e.state === 'post' && !m.e.final)) continue
            rows.push({ game_id: g.id, away_score: m.away, home_score: m.home, state: m.e.state, detail: m.e.detail, source_id: m.e.id, updated_at: new Date().toISOString() })
            left.delete(g.id)
          }
        } catch (e) { ok = false; console.error('live-scores feed', url, e) }
      }
    }
    if (rows.length) {
      const { error: upErr } = await db.from('live_scores').upsert(rows)
      if (upErr) throw upErr
    }
    await db.from('live_score_checks').update({ ok }).eq('id', true)
    // Score any game whose final has stood for ten minutes. The rules for that are in the database.
    const { data: scored, error: autoErr } = await db.rpc('auto_finalize_from_feed')
    if (autoErr) console.error('live-scores auto final', autoErr)
    return json({ scores: await read(), checked_at: new Date(now).toISOString(), ok, finalized: scored ?? [] })
  } catch (e) {
    console.error('live-scores', e)
    return json({ scores: [], checked_at: null, ok: false }, 200)
  }
})
