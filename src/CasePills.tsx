/* Best and worst case for one player, said exactly: the place and the results it depends on. */
import type { Bet, Game, Standing } from './types'
import { money } from './format'
import { ordinal, type PlayerOutlook } from './whatif'
import { caseText, finishRange } from './cases'
import './cases.css'

type Props = { rows: Standing[]; bets: Bet[]; games: Game[]; o: PlayerOutlook }

export function CasePills({ rows, bets, games, o }: Props) {
  const worst = caseText(rows, bets, games, o.player_id, false)
  const best = caseText(rows, bets, games, o.player_id, true)
  if (!worst || !best) return null
  const range = finishRange(rows, bets, games, o.player_id)
  // Other players' results can carry someone past their own best or worst case.
  const lower = range.lowest && range.lowest.rank > Math.max(worst.high, best.high) ? range.lowest : null
  const higher = range.highest && range.highest.rank < Math.min(worst.low, best.low) ? range.highest : null
  return (
    <div className="wi-cases-row">
      <span className="wi-case-pill worst">Worst case <b>{money(o.worst)}</b> · {o.worst <= 0 ? 'busts, ' : ''}{worst.place}<span className="wi-case-note">{worst.note}</span></span>
      <span className="wi-case-pill best">Best case <b>{money(o.best)}</b> · {best.place}<span className="wi-case-note">{best.note}</span></span>
      {lower && <span className="wi-case-pill other">Lowest finish <b>{ordinal(lower.rank)}</b><span className="wi-case-note">{lower.note}, as others pass</span></span>}
      {higher && <span className="wi-case-pill other">Highest finish <b>{ordinal(higher.rank)}</b><span className="wi-case-note">{higher.note}, as others drop</span></span>}
    </div>
  )
}

/** For a player with nothing riding: where others' bets can leave them. */
export function idleFinish({ rows, bets, games, o }: Props) {
  const r = finishRange(rows, bets, games, o.player_id)
  if (!r.highest || !r.lowest) return ''
  return r.highest.rank === r.lowest.rank
    ? `, and finishes ${ordinal(r.highest.rank)} whatever happens`
    : `. Finishes ${ordinal(r.highest.rank)} at best (${r.highest.note}) and ${ordinal(r.lowest.rank)} at worst (${r.lowest.note})`
}

/** The two halves of the "your situation" sentence: "4th, if Packers cover and Under 45.5 hits". */
export function casePhrase({ rows, bets, games, o }: Props, best: boolean) {
  const c = caseText(rows, bets, games, o.player_id, best)
  return c ? c.place : ordinal(best ? o.bestRank : o.worstRank)
}
