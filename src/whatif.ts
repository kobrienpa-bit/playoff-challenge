/* "What if" maths for games in progress. Everything here works only from bets on games that
   have already kicked off (which every player may see) and settled bankrolls. */
import type { Bet, Game, Pick, Standing } from './types'
import { line } from './format'

/** Kicked off (or locked by the commissioner) and no final score yet. */
export const isLive = (g: Game, now = Date.now()) =>
  g.status === 'locked' || (g.status === 'open' && now >= new Date(g.kickoff).getTime())

/** One thing that can go either way: a game's spread, or a game's total. */
export type OutcomeKey = string // `${game_id}:spread` | `${game_id}:total`
export type Scenario = Record<OutcomeKey, Pick | undefined>

export const keyOf = (b: { game_id: number; bet_type: string }): OutcomeKey => `${b.game_id}:${b.bet_type}`
const OPPOSITE: Record<Pick, Pick> = { home: 'away', away: 'home', over: 'under', under: 'over' }
export const opposite = (p: Pick) => OPPOSITE[p]

export function outcomeLabel(g: Game, key: OutcomeKey, pick: Pick, short = false) {
  if (key.endsWith(':total')) {
    const side = `${pick === 'over' ? 'Over' : 'Under'} ${Number(g.total)}`
    return short ? side : `${g.away_team} @ ${g.home_team} ${side.toLowerCase()}`
  }
  const team = pick === 'home' ? g.home_team : g.away_team
  const l = pick === 'home' ? Number(g.spread) : -Number(g.spread)
  return `${team} ${line(l)}${short ? ' cover' : ' to cover'}`
}

export type PlayerOutlook = {
  player_id: string
  now: number
  nowRank: number
  best: number
  worst: number
  bestRank: number
  worstRank: number
  bets: Bet[]
}

/** Bankroll for one player if the scenario's picked outcomes happen. Unpicked outcomes stay pending. */
export function bankrollIn(s: Standing, bets: Bet[], sc: Scenario) {
  let b = Number(s.bankroll)
  for (const x of bets) {
    if (x.player_id !== s.player_id) continue
    const o = sc[keyOf(x)]
    if (o) b += o === x.pick ? Number(x.amount) : -Number(x.amount)
  }
  return b
}

/** What a player is placed by: the bankroll while there is one. Once it is gone, whoever busted
    first is lowest: players already busted keep the order the standings gave them, and anyone
    who busts in this what-if busts after them, so sits just above. */
export function placeKey(r: Standing, bank: number) {
  if (bank > 0) return bank
  return Number(r.bankroll) <= 0 && r.rank != null ? -Number(r.rank) : 0
}

/** Rank and bankroll for every active player under a scenario. Ties share a rank. */
export function standingsIn(rows: Standing[], bets: Bet[], sc: Scenario) {
  const active = rows.filter((r) => !r.disqualified)
  const bank = new Map(active.map((r) => [r.player_id, bankrollIn(r, bets, sc)]))
  const key = new Map(active.map((r) => [r.player_id, placeKey(r, bank.get(r.player_id)!)]))
  const out = new Map<string, { rank: number; bank: number }>()
  for (const r of active) {
    const mine = key.get(r.player_id)!
    let rank = 1
    for (const v of key.values()) if (v > mine) rank++
    out.set(r.player_id, { rank, bank: bank.get(r.player_id)! })
  }
  return out
}

/** The outcomes that have at least one bet riding on them. */
export function openKeys(bets: Bet[]): OutcomeKey[] {
  return [...new Set(bets.map(keyOf))].sort()
}

const sidesOf = (key: OutcomeKey): [Pick, Pick] => (key.endsWith(':total') ? ['over', 'under'] : ['away', 'home'])

/** Every combination of results for the live games (capped so a huge slate can't freeze a phone). */
function* scenarios(keys: OutcomeKey[]): Generator<Scenario> {
  const n = Math.min(keys.length, 14)
  for (let mask = 0; mask < 1 << n; mask++) {
    const sc: Scenario = {}
    for (let i = 0; i < n; i++) sc[keys[i]] = sidesOf(keys[i])[(mask >> i) & 1]
    yield sc
  }
}

/** Best and worst case for every active player across everything that could still happen tonight. */
export function outlooks(rows: Standing[], liveBets: Bet[]): Map<string, PlayerOutlook> {
  const active = rows.filter((r) => !r.disqualified)
  const now = standingsIn(rows, liveBets, {})
  const res = new Map<string, PlayerOutlook>()
  for (const r of active) {
    const mine = liveBets.filter((b) => b.player_id === r.player_id)
    const riding = mine.reduce((t, b) => t + Number(b.amount), 0)
    const n = now.get(r.player_id)!
    res.set(r.player_id, {
      player_id: r.player_id, now: n.bank, nowRank: n.rank,
      best: n.bank + riding, worst: n.bank - riding, bestRank: n.rank, worstRank: n.rank, bets: mine,
    })
  }
  for (const sc of scenarios(openKeys(liveBets))) {
    const s = standingsIn(rows, liveBets, sc)
    for (const [id, v] of s) {
      const o = res.get(id)!
      if (v.rank < o.bestRank) o.bestRank = v.rank
      if (v.rank > o.worstRank) o.worstRank = v.rank
    }
  }
  return res
}

/** The scenario where every one of this player's live bets wins (or loses). */
export function extremeFor(playerId: string, liveBets: Bet[], best: boolean): Scenario {
  const sc: Scenario = {}
  for (const b of liveBets) if (b.player_id === playerId) sc[keyOf(b)] = best ? b.pick : opposite(b.pick)
  return sc
}

export const ordinal = (n: number) => {
  const t = n % 100
  if (t >= 11 && t <= 13) return n + 'th'
  return n + (n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th')
}
