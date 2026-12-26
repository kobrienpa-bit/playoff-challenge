/* "Try a bet": a private calculator on the Bet tab that shows where a win or a loss of a given
   size would put you. It uses settled bankrolls only and never places a bet. */
import { useState } from 'react'
import type { Player, Standing } from './types'
import { money } from './format'
import { placeText } from './rank'
import './whatif.css'

export default function TryBet({ rows, me }: { rows: Standing[]; me: Player }) {
  const [open, setOpen] = useState(false)
  const [choice, setAmt] = useState<number | 'all' | null>(null)
  const mine = rows.find((r) => r.player_id === me.id)
  const myBank = mine ? Number(mine.bankroll) : 0
  if (!mine || mine.disqualified || myBank <= 0) return null

  const options = [10, 25, 50, 100].filter((a) => a < myBank)
  const amt = choice ?? (options.includes(50) ? 50 : options[options.length - 1] ?? 'all')
  const stake = amt === 'all' ? myBank : Math.min(amt, myBank)
  const others = rows.filter((r) => !r.disqualified && r.player_id !== me.id).map((r) => Number(r.bankroll))
  // Where a bankroll of v would put you, written as "2nd" or "tied for 2nd".
  const placeAt = (v: number) => placeText(1 + others.filter((b) => b > v).length, others.includes(v))

  return (
    <div className="try-inline">
      <button className="try-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Try a bet: <span className="muted">where a win or loss puts you</span></span>
        <span className={'chev' + (open ? ' up' : '')} aria-hidden="true" />
      </button>
      {open && (
        <>
          <p className="muted wi-intro">You're {placeAt(myBank)} with {money(myBank)}. Pick an amount to see where a win or a loss would put you.</p>
          <div className="wi-amounts">
            {options.map((a) => <button key={a} className={amt === a ? 'pick on' : 'pick'} aria-pressed={amt === a} onClick={() => setAmt(a)}>{money(a)}</button>)}
            <button className={amt === 'all' ? 'pick on' : 'pick'} aria-pressed={amt === 'all'} onClick={() => setAmt('all')}>All in</button>
          </div>
          <div className="wi-cases">
            <div className="wi-case best"><span>If it wins</span><b>{money(myBank + stake)}</b><span>{placeAt(myBank + stake)}{placeAt(myBank + stake) === placeAt(myBank) ? ' · same place' : ''}</span></div>
            <div className="wi-case worst"><span>If it loses</span><b>{money(myBank - stake)}</b><span>{placeAt(myBank - stake)}{placeAt(myBank - stake) === placeAt(myBank) ? ' · same place' : ''}</span></div>
          </div>
          <p className="muted small">Assumes everyone else stays where they are. Only you see this, and it doesn't place a bet.</p>
        </>
      )}
    </div>
  )
}
