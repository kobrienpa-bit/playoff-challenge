// Reading kickoff times from ESPN's public scoreboard feed (unofficial, no key).

export type Game = { id: number; away_team: string; home_team: string; kickoff: string }
export type Event = { id: string; start: number; state: string; usable: boolean; sides: string[][] }
export type Row = { game_id: number; start: string; state: string }

const DAY = 86_400_000
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** The feed's date for a time: the calendar day in US Eastern, as YYYYMMDD. */
export function feedDate(t: number) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(t)).replaceAll('-', '')
}

// deno-lint-ignore no-explicit-any
export function parseEvents(body: any): Event[] {
  const out: Event[] = []
  for (const e of body?.events ?? []) {
    const c = e?.competitions?.[0]
    // deno-lint-ignore no-explicit-any
    const sides: string[][] = (c?.competitors ?? []).map((x: any) =>
      [x?.team?.displayName, x?.team?.shortDisplayName, x?.team?.name, x?.team?.location, x?.team?.abbreviation].map(norm).filter(Boolean))
    const start = new Date(c?.date ?? e?.date).getTime()
    if (sides.length !== 2 || !Number.isFinite(start)) continue
    const t = e?.status?.type ?? c?.status?.type ?? {}
    const state = String(t.state ?? '')
    // timeValid is false while the time is "to be decided"; the date then holds a placeholder.
    // Postponed and cancelled games are 'post', so they don't count either.
    const usable = (state === 'pre' || state === 'in') && c?.timeValid !== false && !/TBD|POSTPONED|CANCEL/i.test(String(t.name ?? ''))
    out.push({ id: String(e.id), start, state, usable, sides })
  }
  return out
}

/** Does the pool's team name (whatever the commissioner typed) mean this feed team? Same rule as live-scores. */
export function sameTeam(typed: string, names: string[]) {
  const t = norm(typed)
  if (!t) return false
  return names.includes(t) || (t.length >= 4 && !!names[0]?.includes(t)) || (names[0]?.length >= 4 && t.includes(names[0]))
}

/** The one usable feed event for a pool game, within four days of its kickoff. Two different ones: not sure, so none. */
export function matchEvent(g: Game, events: Event[]): Event | null {
  const k = new Date(g.kickoff).getTime()
  const hits = new Map<string, Event>()
  for (const e of events) {
    if (!e.usable || Math.abs(e.start - k) > 4 * DAY) continue
    const [a, b] = e.sides
    if ((sameTeam(g.away_team, a) && sameTeam(g.home_team, b)) || (sameTeam(g.away_team, b) && sameTeam(g.home_team, a))) hits.set(e.id, e)
  }
  return hits.size === 1 ? [...hits.values()][0] : null
}

const NFL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard'
const COLLEGE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80'

/**
 * Looks every game up on its own day first. A game that isn't there may have moved to another day, so then the
 * days around it, and last the college feed (the championship game). The feed only takes one day per request.
 */
export async function lookUp(games: Game[], get: (url: string) => Promise<unknown>) {
  let ok = true
  const cache = new Map<string, Event[]>()
  const load = async (base: string, day: string) => {
    const url = `${base}${base.includes('?') ? '&' : '?'}dates=${day}`
    if (!cache.has(url)) {
      try { cache.set(url, parseEvents(await get(url))) }
      catch (e) { ok = false; cache.set(url, []); console.error('kickoff-sync feed', url, e) }
    }
    return cache.get(url)!
  }
  const rows: Row[] = []
  let left = games
  for (const [base, offsets] of [[NFL, [0]], [COLLEGE, [0]], [NFL, [-1, 0, 1, 2, 3]], [COLLEGE, [-1, 0, 1, 2]]] as [string, number[]][]) {
    if (!ok) break // the feed is down: whatever is left keeps its last known time
    const missing: Game[] = []
    for (const g of left) {
      const k = new Date(g.kickoff).getTime()
      const events: Event[] = []
      for (const o of offsets) events.push(...await load(base, feedDate(k + o * DAY)))
      const e = matchEvent(g, events)
      if (e) rows.push({ game_id: g.id, start: new Date(e.start).toISOString(), state: e.state })
      else missing.push(g)
    }
    left = missing
    if (!left.length) break
  }
  return { rows, ok, unmatched: left.map((g) => g.id) }
}
