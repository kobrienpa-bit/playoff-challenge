/* Live scores for games in progress, and "if the games ended right now" maths.
   The scores come from the live-scores server function (one shared check of a public score feed);
   they are for display only and never settle a bet. Like every other what-if, the maths only ever
   uses bets on games that have kicked off. */
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Bet, Game, Standing } from './types'
import { line } from './format'
import { placeKey } from './whatif'

export type LiveScore = {
  game_id: number
  away_score: number
  home_score: number
  /** 'in' while the game is being played, 'post' once the feed says it is over. */
  state: string
  /** The feed's short game clock, e.g. "8:42 - 3rd". */
  detail: string
  updated_at: string
}
type Reply = { scores?: LiveScore[]; checked_at?: string | null; ok?: boolean | null }

/** Ask the server for the current scores. Returns nothing when there is no feed or it fails. */
export async function fetchLiveScores(): Promise<Reply | null> {
  try {
    const res = await supabase.functions?.invoke('live-scores')
    const r = res?.data as Reply | null | undefined
    return r && Array.isArray(r.scores) ? r : null
  } catch { return null }
}

/** Scores for the games in progress, refreshed every minute while any are live. */
export function useLiveScores(liveIds: string) {
  const [got, setGot] = useState<{ scores: Map<number, LiveScore>; at: number | null; ok: boolean }>({ scores: new Map(), at: null, ok: true })
  useEffect(() => {
    if (!liveIds) return
    let stop = false
    const load = async () => {
      const r = await fetchLiveScores()
      if (stop) return
      // A failed check keeps the last scores on screen and just marks them as delayed.
      if (!r) { setGot((g) => ({ ...g, ok: false })); return }
      setGot({
        scores: new Map(r.scores!.map((s) => [Number(s.game_id), s])),
        at: r.checked_at ? new Date(r.checked_at).getTime() : null,
        ok: r.ok !== false,
      })
    }
    load()
    const t = setInterval(load, 60_000)
    return () => { stop = true; clearInterval(t) }
  }, [liveIds])
  const ids = new Set(liveIds.split(',').filter(Boolean).map(Number))
  const scores = new Map([...got.scores].filter(([id]) => ids.has(id)))
  return { scores, at: got.at, ok: got.ok }
}

/** How a bet stands with this score: 1 winning, -1 losing, 0 exactly on the number (a push).
    "If it ended now" on purpose: an Under counts as winning while the total is under the line. */
export function betNow(b: Bet, s: LiveScore): 1 | -1 | 0 | null {
  const edge = b.bet_type === 'spread'
    ? (b.pick === 'home' ? s.home_score - s.away_score : s.away_score - s.home_score) + Number(b.line)
    : b.pick === 'over' ? s.home_score + s.away_score - Number(b.line) : Number(b.line) - (s.home_score + s.away_score)
  return edge > 0 ? 1 : edge < 0 ? -1 : 0
}

/** Chip class and words for betNow. */
export function nowChip(n: 1 | -1 | 0 | null): { cls: string; text: string } {
  return n === 1 ? { cls: 'ls-chip w', text: 'Winning' } : n === -1 ? { cls: 'ls-chip l', text: 'Losing' }
    : n === 0 ? { cls: 'ls-chip', text: 'Push' } : { cls: 'ls-chip', text: 'Undecided' }
}

/** "Eagles by 4" / "Tied". */
export function leadText(g: Game, s: LiveScore) {
  const d = s.home_score - s.away_score
  return d === 0 ? 'Tied' : `${d > 0 ? g.home_team : g.away_team} by ${Math.abs(d)}`
}

/** Which side of the game's posted lines is ahead right now, in words. */
export function linesNow(g: Game, s: LiveScore): string[] {
  const out: string[] = []
  if (g.spread !== null) {
    const m = s.home_score - s.away_score + Number(g.spread)
    out.push(m === 0 ? `Right on the spread (${g.home_team} ${line(Number(g.spread))})`
      : m > 0 ? `${g.home_team} ${line(Number(g.spread))} covering` : `${g.away_team} ${line(-Number(g.spread))} covering`)
  }
  if (g.total !== null) {
    const pts = s.home_score + s.away_score, t = Number(g.total)
    // Points only go up, so "over" is settled the moment it happens and "under" is only ever "so far".
    out.push(pts > t ? `${pts} points, over ${t}` : pts === t ? `${pts} points, right on ${t}` : `${pts} points, under ${t} so far`)
  }
  return out
}

export type NowRow = { player_id: string; bank: number; rank: number; delta: number; wasRank: number }

/** Everyone's bankroll and place if every game with a score ended as it stands. Ties share a place.
    Bets on a live game with no score yet stay pending and change nothing. */
export function endedNow(rows: Standing[], liveBets: Bet[], scores: Map<number, LiveScore>): Map<string, NowRow> {
  const active = rows.filter((r) => !r.disqualified)
  const before = new Map(active.map((r) => [r.player_id, Number(r.bankroll)]))
  const after = new Map(before)
  for (const b of liveBets) {
    const s = scores.get(b.game_id)
    if (!s || !after.has(b.player_id)) continue
    after.set(b.player_id, after.get(b.player_id)! + (betNow(b, s) ?? 0) * Number(b.amount))
  }
  // Placed by bankroll, and among busted players by who busted first (see placeKey).
  const row = new Map(active.map((r) => [r.player_id, r]))
  const keys = (m: Map<string, number>) => new Map([...m].map(([id, v]) => [id, placeKey(row.get(id)!, v)]))
  const kBefore = keys(before), kAfter = keys(after)
  const place = (m: Map<string, number>, id: string) => { const v = m.get(id)!; let r = 1; for (const x of m.values()) if (x > v) r++; return r }
  const out = new Map<string, NowRow>()
  for (const [id, bank] of after) {
    const was = before.get(id)!
    out.set(id, { player_id: id, bank, rank: place(kAfter, id), delta: bank - was, wasRank: place(kBefore, id) })
  }
  return out
}

/** "1:42 PM" */
export const clockTime = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** One line per player, game, side and number: repeat bets on the same side at the same line read as one
    ("Over 37.5 · $50"). Bets at different lines stay separate because they can settle differently. */
export function mergeBets(bets: Bet[]): Bet[] {
  const out = new Map<string, Bet>()
  for (const b of bets) {
    const k = `${b.player_id}|${b.game_id}|${b.bet_type}|${b.pick}|${Number(b.line)}|${b.result}`
    const had = out.get(k)
    out.set(k, had ? { ...had, amount: Number(had.amount) + Number(b.amount), net: Number(had.net) + Number(b.net) } : b)
  }
  return [...out.values()]
}
