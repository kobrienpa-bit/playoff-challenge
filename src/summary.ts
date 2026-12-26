/* A short plain-English read of the live bets, shown above the leaderboard. */
import type { Bet, Game, Standing } from './types'
import { keyOf, ordinal, outcomeLabel, type PlayerOutlook } from './whatif'
import { placeText } from './rank'

const joinNames = (xs: string[]) =>
  xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]

/** One storyline: a short news-style headline and its sentence. */
export type Story = { head: string; text: string }

/** A short plain-English read of the night, written from the live bets alone. */
export function summarize(rows: Standing[], liveBets: Bet[], games: Game[], looks: Map<string, PlayerOutlook>): Story[] {
  if (!liveBets.length) return []
  const name = (id: string) => rows.find((r) => r.player_id === id)?.display_name ?? 'Someone'
  const game = (id: number) => games.find((g) => g.id === id)
  const usd = (n: number) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })
  const out: Story[] = []
  const add = (head: string, text: string) => out.push({ head, text })
  const all = [...looks.values()]

  // Anyone all in: live bets that add up to their whole bankroll.
  const allIn = all.filter((o) => o.bets.length > 0 && o.worst <= 0)
  if (allIn.length)
    add(allIn.length === 1 ? `${name(allIn[0].player_id)} goes all in` : `${allIn.length} players all in`, `${joinNames(allIn.map((o) => name(o.player_id)))} ${allIn.length > 1 ? 'are' : 'is'} all in${allIn.length === 1 ? `, with ${usd(allIn[0].now)} riding` : ''}: win and the bankroll doubles, lose and it is gone.`)

  // The biggest possible climb and fall in the standings, for players with money riding.
  const place = (rank: number) => placeText(rank, all.filter((o) => o.nowRank === rank).length > 1)
  const betting = all.filter((o) => o.bets.length > 0)
  const climber = [...betting].sort((a, b) => (b.nowRank - b.bestRank) - (a.nowRank - a.bestRank) || b.best - a.best)[0]
  const faller = [...betting].sort((a, b) => (b.worstRank - b.nowRank) - (a.worstRank - a.nowRank) || a.worst - b.worst)[0]
  const up = climber && climber.nowRank > climber.bestRank
    ? `${name(climber.player_id)} could climb the most, from ${place(climber.nowRank)} to as high as ${ordinal(climber.bestRank)} if the bets hit` : ''
  const down = faller && faller.worstRank > faller.nowRank
    ? `${name(faller.player_id)} could fall the furthest, from ${place(faller.nowRank)} down to ${ordinal(faller.worstRank)} if the bets miss` : ''
  if (up && down) add('Biggest movers', `${up}, and ${down}.`)
  else if (up || down) add(up ? 'Room to climb' : 'Room to fall', `${up || down}.`)
  else add('No places can change', 'Nobody can change places on these bets, only the gaps between players.')

  // The biggest single bet (and the runner-up when it is close in size).
  const byAmount = [...liveBets].sort((a, b) => Number(b.amount) - Number(a.amount))
  const top = byAmount[0], g0 = game(top.game_id)
  if (g0) {
    let s = `${name(top.player_id)} has the biggest bet on the board: ${usd(top.amount)} on ${outcomeLabel(g0, keyOf(top), top.pick, true).replace(/ cover$/, '')}.`
    const second = byAmount.find((b) => b.player_id !== top.player_id)
    const g1 = second && game(second.game_id)
    if (second && g1 && Number(second.amount) >= Number(top.amount) * 0.6)
      s += ` ${name(second.player_id)} is next with ${usd(second.amount)} on ${outcomeLabel(g1, keyOf(second), second.pick, true).replace(/ cover$/, '')}.`
    add('Biggest bet on the board', s)
  }

  // Who can take the lead, or whether the leader is safe.
  const leaders = all.filter((o) => o.nowRank === 1)
  const chasers = all.filter((o) => o.nowRank > 1 && o.bestRank === 1)
  if (chasers.length) add('Fight for 1st', `${joinNames(chasers.map((o) => name(o.player_id)))} could take over 1st place.`)
  else if (leaders.length === 1 && leaders[0].worstRank === 1) add('Safe at the top', `${name(leaders[0].player_id)} stays in 1st no matter what happens.`)

  // Someone with nothing riding whose place could still slip a long way.
  const exposed = all.filter((o) => !o.bets.length).sort((a, b) => (b.worstRank - b.nowRank) - (a.worstRank - a.nowRank))[0]
  if (exposed && exposed.worstRank - exposed.nowRank >= 2)
    add('A place at risk', `${name(exposed.player_id)}'s ${ordinal(exposed.nowRank)} place is at risk: others' bets could push it down to ${ordinal(exposed.worstRank)}.`)

  // The biggest head-to-head: two players on opposite sides of the same line.
  let duel: { a: Bet; b: Bet; size: number } | null = null
  for (const a of liveBets) for (const b of liveBets) {
    if (a.id >= b.id || keyOf(a) !== keyOf(b) || a.pick === b.pick || a.player_id === b.player_id) continue
    const size = Math.min(Number(a.amount), Number(b.amount))
    if (!duel || size > duel.size) duel = { a, b, size }
  }
  const gd = duel && game(duel.a.game_id)
  if (duel && gd)
    add('Head to head', `${name(duel.a.player_id)} and ${name(duel.b.player_id)} are on opposite sides of ${gd.away_team} @ ${gd.home_team} (${duel.a.bet_type === 'total' ? 'over/under' : 'the spread'}), so one gains what the other loses.`)

  // Anyone sitting the live games out.
  const idle = all.filter((o) => o.bets.length === 0)
  if (idle.length && idle.length < all.length && idle.length <= 3)
    add('Sitting this one out', `${joinNames(idle.map((o) => name(o.player_id)))} ${idle.length > 1 ? 'have' : 'has'} nothing riding on the games in progress.`)
  return out
}
