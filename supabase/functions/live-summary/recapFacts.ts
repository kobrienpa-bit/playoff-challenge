/* The facts behind the after-games recap ("payout receipt") on Standings.
   This file has no imports on purpose: the same copy runs in the browser (for the built-in fallback text)
   and in the live-summary edge function (supabase/functions/live-summary/recapFacts.ts), which hands the
   facts to Claude. Keep the two copies identical. Everything here is about finished, settled games,
   whose bets every player can already see. */

export type RGame = {
  id: number; away_team: string; home_team: string; kickoff: string
  spread: number | null; total: number | null; status: string
  away_score: number | null; home_score: number | null
}
export type RBet = {
  id: number; player_id: string; game_id: number; bet_type: string; pick: string
  amount: number; line: number; result: string; net: number; all_in: boolean
}
export type RRow = { player_id: string; display_name: string; bankroll: number; disqualified: boolean }

const H12 = 12 * 3600_000

/** A game is live once it kicks off (or is locked) until it is final. */
const isLive = (g: RGame, now: number) =>
  g.status === 'locked' || (g.status === 'open' && new Date(g.kickoff).getTime() <= now)

/** The last settle: the final games played within 12 hours of the most recent final game. Empty while any
    game is live, or while a finished game's bets are still waiting to settle. */
export function lastSettle(games: RGame[], bets: RBet[], now: number): RGame[] {
  if (games.some((g) => isLive(g, now))) return []
  const finals = games.filter((g) => g.status === 'final').sort((a, b) => b.kickoff.localeCompare(a.kickoff))
  if (!finals.length) return []
  const last = new Date(finals[0].kickoff).getTime()
  const batch = finals.filter((g) => last - new Date(g.kickoff).getTime() <= H12)
  const ids = new Set(batch.map((g) => g.id))
  if (bets.some((b) => ids.has(b.game_id) && b.result === 'pending')) return []
  if (!bets.some((b) => ids.has(b.game_id) && b.result !== 'void')) return []
  return batch.sort((a, b) => a.kickoff.localeCompare(b.kickoff))
}

const fmtLine = (n: number) => (n > 0 ? '+' : '') + n
export function pickText(g: RGame, b: RBet) {
  if (b.bet_type === 'total') return `${b.pick === 'over' ? 'Over' : 'Under'} ${Number(b.line)}`
  return `${b.pick === 'home' ? g.home_team : g.away_team} ${fmtLine(Number(b.line))}`
}

/** How far the bet finished from its line, in points: positive won, negative lost, 0 pushed. */
function margin(g: RGame, b: RBet) {
  const hs = Number(g.home_score), as = Number(g.away_score)
  if (b.bet_type === 'total') return b.pick === 'over' ? hs + as - Number(b.line) : Number(b.line) - (hs + as)
  const mine = b.pick === 'home' ? hs - as : as - hs
  return mine + Number(b.line)
}

function ranks(bank: Map<string, number>) {
  const out = new Map<string, number>()
  for (const [id, v] of bank) { let r = 1; for (const w of bank.values()) if (w > v) r++; out.set(id, r) }
  return out
}

export function recapFacts(rows: RRow[], batch: RGame[], allBets: RBet[]) {
  const ids = new Set(batch.map((g) => g.id))
  const game = new Map(batch.map((g) => [g.id, g]))
  const bets = allBets.filter((b) => ids.has(b.game_id) && b.result !== 'void' && b.result !== 'pending')
  const active = rows.filter((r) => !r.disqualified)
  const name = new Map(rows.map((r) => [r.player_id, r.display_name]))
  const after = new Map(active.map((r) => [r.player_id, Number(r.bankroll)]))
  const net = new Map<string, number>()
  for (const b of bets) net.set(b.player_id, (net.get(b.player_id) ?? 0) + Number(b.net))
  const before = new Map([...after].map(([id, v]) => [id, v - (net.get(id) ?? 0)]))
  const rAfter = ranks(after), rBefore = ranks(before)
  const tied = (m: Map<string, number>, r: number) => [...m.values()].filter((x) => x === r).length > 1
  const bet = (b: RBet) => {
    const g = game.get(b.game_id)!
    return { name: name.get(b.player_id) ?? '?', pick: pickText(g, b), game: `${g.away_team} at ${g.home_team}`, amount: Number(b.amount), result: b.result }
  }
  const people = active.map((r) => {
    const mine = bets.filter((b) => b.player_id === r.player_id)
    return {
      id: r.player_id, name: r.display_name, net: net.get(r.player_id) ?? 0, count: mine.length,
      wins: mine.filter((b) => b.result === 'win').length, losses: mine.filter((b) => b.result === 'loss').length,
      before: before.get(r.player_id)!, after: after.get(r.player_id)!,
      place_before: rBefore.get(r.player_id)!, place_after: rAfter.get(r.player_id)!,
    }
  })
  const bettors = people.filter((p) => p.count > 0)
  /** Everyone level on the most of something (up to 3), or an empty list when nobody has any. */
  const top = <T,>(list: T[], size: (x: T) => number) => {
    const most = Math.max(0, ...list.map(size))
    // Real players before the robots (names ending in the robot emoji) when they're level (Ty, 2026-12-20).
    const bot = (x: T) => Number(/\u{1F916}\s*$/u.test((x as { name?: string }).name ?? ''))
    return most > 0 ? list.filter((x) => size(x) === most).sort((a, b) => bot(a) - bot(b)).slice(0, 3) : []
  }
  const mover = (p: typeof people[number]) => ({
    name: p.name, place_before: p.place_before, tied_before: tied(rBefore, p.place_before),
    place_now: p.place_after, tied_now: tied(rAfter, p.place_after), bankroll_now: p.after, net: p.net,
  })
  const lead = people.filter((p) => p.place_after === 1)
  return {
    games: batch.map((g) => {
      const hs = Number(g.home_score), as = Number(g.away_score), pts = hs + as
      const sp = g.spread == null ? null : Number(g.spread)
      const cover = sp == null ? null : hs - as + sp === 0 ? 'push' : hs - as + sp > 0 ? `${g.home_team} ${fmtLine(sp)} covered` : `${g.away_team} ${fmtLine(-sp)} covered`
      const tot = g.total == null ? null : pts === Number(g.total) ? 'push' : pts > Number(g.total) ? `Over ${Number(g.total)} hit` : `Under ${Number(g.total)} hit`
      return { matchup: `${g.away_team} at ${g.home_team}`, final: `${g.away_team} ${as}, ${g.home_team} ${hs}`, spread_result: cover, total_result: tot }
    }),
    totals: {
      bets_settled: bets.length,
      players_who_bet: bettors.length,
      paid_out: bets.filter((b) => Number(b.net) > 0).reduce((t, b) => t + Number(b.net), 0),
      lost_to_the_house: bets.filter((b) => Number(b.net) < 0).reduce((t, b) => t - Number(b.net), 0),
    },
    busted: people.filter((p) => p.after <= 0 && p.before > 0).map((p) => ({ name: p.name, lost: -p.net })),
    all_in_bets: bets.filter((b) => b.all_in).map(bet),
    biggest_bets: [...bets].sort((a, b) => Number(b.amount) - Number(a.amount) || a.id - b.id).slice(0, 3).map(bet),
    biggest_winners: top(bettors, (p) => p.net).map(mover),
    biggest_losers: top(bettors, (p) => -p.net).map(mover),
    bad_beats: bets.filter((b) => b.result === 'loss' && margin(game.get(b.game_id)!, b) >= -1.5)
      .sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 3)
      .map((b) => ({ ...bet(b), lost_by_points: -margin(game.get(b.game_id)!, b) })),
    hot_hands: bettors.filter((p) => p.wins >= 2 && p.losses === 0).sort((a, b) => b.net - a.net).slice(0, 3)
      .map((p) => ({ name: p.name, record: `${p.wins}-0`, net: p.net })),
    ice_cold: bettors.filter((p) => p.losses >= 2 && p.wins === 0).sort((a, b) => a.net - b.net).slice(0, 3)
      .map((p) => ({ name: p.name, record: `0-${p.losses}`, net: p.net })),
    biggest_climb: top(bettors, (p) => p.place_before - p.place_after).map(mover),
    biggest_fall: top(bettors, (p) => p.place_after - p.place_before).map(mover),
    leader_now: { names: lead.map((p) => p.name), tied: lead.length > 1, bankroll: lead[0]?.after ?? null },
  }
}
export type RecapFacts = ReturnType<typeof recapFacts>

export type RecapItem = { tag: string; head: string; text: string }
export const TAGS = ['BUSTED', 'WHALE', 'BAD BEAT', 'HOT HAND', 'ICE COLD', 'CLIMBER', 'FALLER', 'ALL IN', 'LEADER', 'CASHED']

const $ = (n: number) => '$' + Math.round(Math.abs(n))
const names = (xs: { name: string }[]) =>
  xs.length <= 1 ? xs[0]?.name ?? '' : `${xs.slice(0, -1).map((x) => x.name).join(', ')} and ${xs[xs.length - 1].name}`
const ord = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
const place = (n: number, t: boolean) => (t ? 'tied for ' : '') + ord(n)

/** Plain built-in recap, used until (or instead of) Claude's version. */
export function fallbackRecap(f: RecapFacts): { title: string; items: RecapItem[] } {
  const items: RecapItem[] = []
  if (f.busted.length) items.push({ tag: 'BUSTED', head: f.busted.length > 1 ? 'Down to zero' : `${f.busted[0].name} is busted`, text: `${names(f.busted)} ${f.busted.length > 1 ? 'are' : 'is'} out of money.` })
  const w = f.biggest_winners[0]
  if (w) items.push({ tag: 'CASHED', head: `${w.name} cashes in`, text: `${names(f.biggest_winners)} won ${$(w.net)} and ${f.biggest_winners.length > 1 ? 'sit' : 'sits'} ${place(w.place_now, w.tied_now)}.` })
  const big = f.biggest_bets[0]
  if (big) items.push({ tag: 'WHALE', head: 'Biggest ticket', text: `${big.name} put ${$(big.amount)} on ${big.pick} and ${big.result === 'win' ? 'won' : big.result === 'push' ? 'pushed' : 'lost'}.` })
  const bb = f.bad_beats[0]
  if (bb) items.push({ tag: 'BAD BEAT', head: 'So close', text: `${bb.name} lost ${$(bb.amount)} on ${bb.pick} by ${bb.lost_by_points} point${bb.lost_by_points === 1 ? '' : 's'}.` })
  if (f.hot_hands.length) items.push({ tag: 'HOT HAND', head: 'Perfect day', text: `${names(f.hot_hands)} went ${f.hot_hands[0].record}.` })
  if (f.ice_cold.length) items.push({ tag: 'ICE COLD', head: 'Rough day', text: `${names(f.ice_cold)} went ${f.ice_cold[0].record}.` })
  const c = f.biggest_climb[0]
  if (c) items.push({ tag: 'CLIMBER', head: 'Moving up', text: `${names(f.biggest_climb)} climbed from ${place(c.place_before, c.tied_before)} to ${place(c.place_now, c.tied_now)}.` })
  const d = f.biggest_fall[0]
  if (d) items.push({ tag: 'FALLER', head: 'Sliding down', text: `${names(f.biggest_fall)} slipped from ${place(d.place_before, d.tied_before)} to ${place(d.place_now, d.tied_now)}.` })
  const L = f.leader_now
  const title = w ? `${w.name} cleans up` : L.names.length ? `${names(L.names.map((name) => ({ name })))} on top` : 'The books are settled'
  return { title, items: items.slice(0, 5) }
}
