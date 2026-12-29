// Round penalties and "how did they get to that bankroll" (Ty, 2026-12-29). Plain maths, no database, so it can be tested.
// Only ever pass bets on games that have kicked off.
export type PRound = { id: number; name: string; min_bet: number; missed_penalty: number; disqualify_on_miss: boolean }
export type PAdj = { player_id: string; round_id: number | null; kind: string; amount: number; reason: string | null; created_at: string }
type G = { id: number; round_id: number; kickoff: string; status: string }
type B = { player_id: string; game_id: number; amount: number; result: string; net: number; all_in: boolean }
type S = { player_id: string; display_name: string; bankroll: number; disqualified: boolean }

export const money = (n: number) => (n < 0 ? '-$' : '$') + String(Math.round(Math.abs(n) * 100) / 100)
const plus = (n: number) => (n > 0 ? '+' : '') + money(n)
const cost = (r: PRound) => (r.disqualify_on_miss ? 'disqualified' : money(Number(r.missed_penalty)))
const begun = (g: G, now: number) => g.status === 'locked' || g.status === 'final' || new Date(g.kickoff).getTime() <= now
/** A round is closed when it had games and none is left to kick off, hidden drafts included. */
const closed = (r: number, games: G[], now: number) => {
  const mine = games.filter((g) => g.round_id === r)
  return mine.some((g) => g.status !== 'draft') && !mine.some((g) => !begun(g, now))
}
const roundTotal = (id: string, r: number, games: G[], bets: B[]) => {
  const ids = new Set(games.filter((g) => g.round_id === r).map((g) => g.id))
  const mine = bets.filter((b) => b.player_id === id && ids.has(b.game_id))
  return { sum: mine.reduce((t, b) => t + Number(b.amount), 0), allIn: mine.some((b) => b.all_in) }
}

export function penaltyFacts(rounds: PRound[], adjs: PAdj[], games: G[], bets: B[], rows: S[], now: number) {
  const name = new Map(rows.map((r) => [r.player_id, r.display_name]))
  const pens = adjs.filter((a) => a.kind === 'penalty')
  return {
    rules: rounds.map((r) => ({ round: r.name, minimum: money(Number(r.min_bet)), penalty: cost(r) })),
    charged: rounds.map((r) => ({ round: r.name, players: pens.filter((a) => a.round_id === r.id).map((a) => `${name.get(a.player_id) ?? '?'} ${money(Number(a.amount))}`) }))
      .filter((x) => x.players.length),
    disqualified: rows.filter((r) => r.disqualified).map((r) => r.display_name),
    // Every game has kicked off, so nothing here is sealed.
    under_minimum_not_charged_yet: rounds.filter((r) => closed(r.id, games, now) && !pens.some((a) => a.round_id === r.id))
      .map((r) => ({ round: r.name, players: rows.filter((p) => {
        const t = roundTotal(p.player_id, r.id, games, bets)
        return !p.disqualified && Number(p.bankroll) > 0 && !t.allIn && t.sum < Number(r.min_bet)
      }).map((p) => p.display_name) })).filter((x) => x.players.length),
  }
}

/** Every dollar from the $200 start to the settled bankroll, in order, with a running balance. */
export function bankrollHistory(row: S, start: number, rounds: PRound[], adjs: PAdj[], games: G[], bets: B[], label: (b: B) => string, now: number) {
  const round = (id: number | null) => rounds.find((r) => r.id === id)
  const settled = bets.filter((b) => b.player_id === row.player_id && b.result !== 'pending' && b.result !== 'void')
  const mine = adjs.filter((a) => a.player_id === row.player_id)
  const ev = [
    ...settled.map((b) => {
      const g = games.find((x) => x.id === b.game_id)!
      const did = b.result === 'win' ? 'won' : b.result === 'loss' ? 'lost' : 'push, stake back'
      return { t: new Date(g.kickoff).getTime(), amt: Number(b.net), text: `${round(g.round_id)?.name ?? 'Game'}: ${money(Number(b.amount))} on ${label(b)}, ${did}` }
    }),
    ...mine.map((a) => {
      const r = round(a.round_id)
      if (a.kind !== 'penalty') return { t: new Date(a.created_at).getTime(), amt: Number(a.amount), text: `Commissioner adjustment${a.reason ? ` ("${a.reason.slice(0, 120)}")` : ''}` }
      const had = r && closed(r.id, games, now) ? `, bet ${money(roundTotal(row.player_id, r.id, games, bets).sum)} of the ${money(Number(r.min_bet))} minimum` : ''
      return { t: new Date(a.created_at).getTime(), amt: Number(a.amount), text: `PENALTY, ${r?.name ?? 'round'}${had}` }
    }),
  ].sort((a, b) => a.t - b.t)
  let bal = start
  const steps = ev.map((e) => { bal += e.amt; return `${e.text}: ${plus(e.amt)}, bankroll ${money(bal)}` })
  const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0)
  const count = (r: string) => settled.filter((b) => b.result === r).length
  return {
    started_with: money(start),
    steps,
    totals: {
      bets: `${count('win')} won, ${count('loss')} lost${count('push') ? `, ${count('push')} pushed` : ''}: ${plus(sum(settled.map((b) => Number(b.net))))}`,
      penalties: plus(sum(mine.filter((a) => a.kind === 'penalty').map((a) => Number(a.amount)))),
      commissioner_adjustments: plus(sum(mine.filter((a) => a.kind !== 'penalty').map((a) => Number(a.amount)))),
    },
    settled_bankroll_now: money(Number(row.bankroll)),
    ...(row.disqualified ? { disqualified: true } : {}),
  }
}
