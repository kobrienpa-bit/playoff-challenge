/* Between games: the next game as a one-line ticket. Matchup and lines on the left, the countdown in LED,
   a Bet button; one small line under the matchup carries your bet, the round minimum and the other open games. */
import type { Bet, Game } from './types'
import { betLabel, countdown, line, money, startsText } from './format'
import './ngTicket.css'
import './teams.css'
import { Matchup } from './teams'

const hasLines = (g: Game) => g.spread !== null || g.total !== null

/** "Jaguars -2.5 · O/U 47.5" */
function linesText(g: Game) {
  const parts: string[] = []
  if (g.spread !== null) {
    const s = Number(g.spread)
    // The favorite is the side with the negative number.
    parts.push(s <= 0 ? `${g.home_team} ${line(s)}` : `${g.away_team} ${line(-s)}`)
  }
  if (g.total !== null) parts.push(`O/U ${Number(g.total)}`)
  return parts.join(' · ')
}

/** The round minimum for this player: how much is still due (0 = met), and whether it has to be everything they have left. */
export type MinState = { due: number; allOf: number | null } | null

export function NextGame({ games, myBets, now, min }: { games: Game[]; myBets: Bet[]; now: number; min: MinState }) {
  const upcoming = games.filter((g) => g.status === 'open' && new Date(g.kickoff).getTime() > now)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff))
  const g = upcoming[0]
  if (!g) {
    return (
      <section className="ngt empty" aria-label="Next game">
        <div className="ngt-m"><b>Next game: not set yet</b><small>It shows here with a countdown once it's added</small></div>
        <div className="ngt-cd"><span>--:--</span><small>NO GAME</small></div>
      </section>
    )
  }
  const lines = hasLines(g)
  const mine = myBets.filter((b) => b.game_id === g.id && b.result !== 'void')
  const others = upcoming.slice(1).filter(hasLines).length
  const due = lines && min && min.due > 0
  const go = () => { location.hash = `#/bet/${g.id}` }
  const you = mine.length === 1
    ? `You: ${betLabel(mine[0], g)} ${money(Number(mine[0].amount))}`
    : mine.length > 1 ? `You: ${mine.length} bets, ${money(mine.reduce((t, b) => t + Number(b.amount), 0))}` : ''
  return (
    <section className={'ngt' + (!lines ? ' wait' : due ? ' due' : '')} aria-label="Next game">
      <div className="ngt-m">
        <span className="ngt-eye">NEXT GAME TO BET</span>
        <b><Matchup g={g} /></b>
        <small>
          {lines ? linesText(g) : <>{startsText(g.kickoff)} · <span className="ngt-wait">Lines not posted yet</span></>}
          {lines && (you || (min && min.due === 0)) && <> · <span className="ngt-ok">{you}{you && min && min.due === 0 ? ' ' : ''}{min && min.due === 0 ? '✓ min' : ''}</span></>}
          {due && <> · <span className="ngt-due">{min!.allOf !== null ? <>Bet your last <b>{money(min!.allOf)}</b></> : <><b>{money(min!.due)} to go</b> on the minimum</>}</span></>}
          {lines && others > 0 && <> · +{others} open</>}
        </small>
      </div>
      <div className="ngt-cd"><span>{countdown(g.kickoff, now)}</span><small>{lines ? 'LOCKS IN' : 'STARTS IN'}</small></div>
      <button className="ngt-go" onClick={go} disabled={!lines} aria-label={lines ? `Bet on ${g.away_team} at ${g.home_team}` : 'Lines not posted yet'}>Bet <span aria-hidden="true">›</span></button>
    </section>
  )
}
