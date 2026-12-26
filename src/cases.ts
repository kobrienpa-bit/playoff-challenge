/* Exact wording for a player's best and worst case: the place they would finish, and the
   results it depends on. Works only from bets on games that have kicked off. */
import type { Bet, Game, Pick, Standing } from './types'
import { keyOf, openKeys, opposite, ordinal, standingsIn, type OutcomeKey, type Scenario } from './whatif'

export type CaseText = {
  /** "1st", "tied for 2nd", "2nd or 3rd", "2nd to 5th" */
  place: string
  /** "if Packers cover", or how the place splits on someone else's result */
  note: string
  low: number
  high: number
}

const sidesOf = (key: OutcomeKey): [Pick, Pick] => (key.endsWith(':total') ? ['over', 'under'] : ['away', 'home'])
const MAX_OTHER = 10

/** "Packers cover", "the Packers game goes Over 45.5". A total names its game, because the
    reader may not know which game an Over or Under belongs to. */
export function resultText(games: Game[], key: OutcomeKey, pick: Pick) {
  const g = games.find((x) => x.id === Number(key.split(':')[0]))
  if (key.endsWith(':total')) {
    const side = `${pick === 'over' ? 'Over' : 'Under'}${g ? ' ' + Number(g.total) : ''}`
    return g ? `the ${g.home_team} game goes ${side}` : `${side} hits`
  }
  const team = g ? (pick === 'home' ? g.home_team : g.away_team) : pick
  // "Packers cover", but "Ohio State covers".
  return `${team} ${/s$/i.test(team) ? 'cover' : 'covers'}`
}
/** "the Packers spread", "the Packers game total": a result without saying which way it goes. */
function resultName(games: Game[], key: OutcomeKey) {
  const g = games.find((x) => x.id === Number(key.split(':')[0]))
  if (!g) return 'another result'
  return key.endsWith(':total') ? `the ${g.home_team} game total` : `the ${g.home_team}-${g.away_team} spread`
}
const and = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1])

function placeIn(rows: Standing[], bets: Bet[], sc: Scenario, id: string) {
  const s = standingsIn(rows, bets, sc)
  const rank = s.get(id)?.rank ?? 0
  let same = 0
  for (const v of s.values()) if (v.rank === rank) same++
  return { rank, tied: same > 1 }
}
const say = (p: { rank: number; tied: boolean }) => (p.tied ? 'tied for ' : '') + ordinal(p.rank)

/** Where the player finishes if all of their live bets win (best) or all lose (worst). */
export function caseText(rows: Standing[], liveBets: Bet[], games: Game[], playerId: string, best: boolean): CaseText | null {
  const mine = liveBets.filter((b) => b.player_id === playerId)
  if (!mine.length) return null
  const fixed: Scenario = {}
  for (const b of mine) fixed[keyOf(b)] = best ? b.pick : opposite(b.pick)
  const own = Object.keys(fixed)
  const others = openKeys(liveBets).filter((k) => !(k in fixed))
  // The bets are listed right above the box, so with more than one just say "both bets win".
  const count = new Set(mine.map((b) => `${keyOf(b)}:${b.pick}`)).size
  const cond = count === 1 ? resultText(games, own[0], fixed[own[0]]!)
    : `${count === 2 ? 'both' : `all ${count}`} bets ${best ? 'win' : 'lose'}`

  // Every way the results the player has no bet on could go.
  const n = Math.min(others.length, MAX_OTHER)
  const seen: { sc: Scenario; rank: number; tied: boolean }[] = []
  for (let mask = 0; mask < 1 << n; mask++) {
    const sc: Scenario = { ...fixed }
    for (let i = 0; i < n; i++) sc[others[i]] = sidesOf(others[i])[(mask >> i) & 1]
    seen.push({ sc, ...placeIn(rows, liveBets, sc, playerId) })
  }
  const low = Math.min(...seen.map((x) => x.rank)), high = Math.max(...seen.map((x) => x.rank))
  if (low === high && others.length <= MAX_OTHER) {
    // Tied only counts when it is tied every way.
    return { place: say({ rank: low, tied: seen.every((x) => x.tied) }), note: `if ${cond}`, low, high }
  }
  // Which of the other results change the place at all?
  const matters = others.slice(0, n).filter((_k, i) => seen.some((x, mask) => x.rank !== seen[mask ^ (1 << i)].rank))
  const place = high - low === 1 ? `${ordinal(low)} or ${ordinal(high)}` : `${ordinal(low)} to ${ordinal(high)}`
  if (matters.length === 1 && others.length <= MAX_OTHER) {
    const k = matters[0]
    const parts = sidesOf(k)
      .map((side) => ({ side, rank: seen.find((x) => x.sc[k] === side)!.rank }))
      .sort((a, b) => a.rank - b.rank)
      .map((x) => `${ordinal(x.rank)} if ${resultText(games, k, x.side)}`)
    const lead = count === 1 ? `If ${cond}` : cond.charAt(0).toUpperCase() + cond.slice(1)
    return { place, note: `${lead}: ${parts.join(', ')}`, low, high }
  }
  // Say which results decide where in the range they land, not a bare "depending on the other results".
  if (others.length > MAX_OTHER) return { place, note: `if ${cond}. Other results decide the exact spot`, low, high }
  if (matters.length === 2) {
    return { place, note: `if ${cond}. The exact spot comes down to ${and(matters.map((k) => resultName(games, k)))}`, low, high }
  }
  // More than two: name the one that swings the place most.
  const swing = (k: OutcomeKey) => {
    const i = others.indexOf(k)
    return seen.reduce((t, x, mask) => t + Math.abs(x.rank - seen[mask ^ (1 << i)].rank), 0)
  }
  const top = [...matters].sort((a, b) => swing(b) - swing(a))[0]
  return { place, note: `if ${cond}. Other results decide the exact spot, mostly ${resultName(games, top)}`, low, high }
}

/** The highest and lowest place the player can actually finish, over every way the live results
    could go, with the results that produce each. Other players' results can move someone further
    than their own bets do, so these can fall outside the best and worst case. */
export function finishRange(rows: Standing[], liveBets: Bet[], games: Game[], playerId: string) {
  const keys = openKeys(liveBets).slice(0, 14)
  let hi: { rank: number; sc: Scenario } | null = null, lo: { rank: number; sc: Scenario } | null = null
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const sc: Scenario = {}
    keys.forEach((k, i) => { sc[k] = sidesOf(k)[(mask >> i) & 1] })
    const rank = placeIn(rows, liveBets, sc, playerId).rank
    if (!hi || rank < hi.rank) hi = { rank, sc }
    if (!lo || rank > lo.rank) lo = { rank, sc }
  }
  const describe = (x: { rank: number; sc: Scenario } | null) => {
    if (!x) return null
    // Leave out results that make no difference to this place.
    // List the results that move the place most first, so "and more" hides the small ones.
    const needed = keys
      .map((k) => ({ k, shift: Math.abs(placeIn(rows, liveBets, { ...x.sc, [k]: opposite(x.sc[k]!) }, playerId).rank - x.rank) }))
      .filter((n) => n.shift > 0)
      .sort((a, b) => b.shift - a.shift)
      .map((n) => n.k)
    const list = (needed.length ? needed : keys).slice(0, 3)
    return { rank: x.rank, note: `if ${and(list.map((k) => resultText(games, k, x.sc[k]!)))}${needed.length > 3 ? ' and more' : ''}` }
  }
  return { highest: describe(hi), lowest: describe(lo) }
}
