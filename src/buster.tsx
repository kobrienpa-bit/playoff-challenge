/* Buster: the house bot everyone tries to beat. Beat him and you're entered in a prize drawing.
   His name opens the rules; the rest of his row works like anyone's (tap or the arrow shows his bets). */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import type { Player, Standing } from './types'
import { money } from './format'
import { Sheet } from './standingsUi'
import './buster.css'

type Ctx = { id: string | null; beats: (playerId: string) => boolean; open: () => void }
const BusterCtx = createContext<Ctx>({ id: null, beats: () => false, open: () => {} })

export const busterOf = (players: Player[]) => players.find((p) => p.bot_kind === 'buster') ?? null

/** Beating Buster: more money than him, or (once he's busted) not busting before he did.
    Same-game busts share a rank, so they count as not busting before him. */
export function beatsBuster(r: Standing, b: Standing | undefined) {
  if (!b || r.player_id === b.player_id || r.disqualified) return false
  const mine = Number(r.bankroll), his = Number(b.bankroll)
  if (mine > his) return true
  if (his > 0) return false
  if (mine > 0) return true
  return r.rank != null && b.rank != null && Number(r.rank) <= Number(b.rank)
}

export function BusterProvider({ players, rows, children }: { players: Player[]; rows: Standing[]; children: ReactNode }) {
  const buster = busterOf(players)
  const [show, setShow] = useState(false)
  const b = buster ? rows.find((r) => r.player_id === buster.id) : undefined
  const beating = new Set(rows.filter((r) => beatsBuster(r, b)).map((r) => r.player_id))
  const value: Ctx = { id: buster?.id ?? null, beats: (id) => beating.has(id), open: () => setShow(true) }
  return (
    <BusterCtx.Provider value={value}>
      {children}
      {show && b && <BusterRules id={b.player_id} bank={Number(b.bankroll)} n={beating.size} onClose={() => setShow(false)} />}
    </BusterCtx.Provider>
  )
}

/** A player's name in any Standings row: Buster gets his badge and opens the rules; anyone beating him gets a ticket. */
export function PName({ id, name }: { id: string; name: string }) {
  const c = useContext(BusterCtx)
  if (id === c.id) {
    return (
      <span className="bb-name" role="button" tabIndex={0} aria-label="Buster: how to beat him"
        onClick={(e) => { e.stopPropagation(); c.open() }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); c.open() } }}>
        {name}<span className="bb-badge">BEAT BUSTER</span>
      </span>
    )
  }
  return <>{name}{c.beats(id) && (
    <span className="bb-ticket" role="button" tabIndex={0} title="Beating Buster: in the prize drawing" aria-label="beating Buster: how it works"
      onClick={(e) => { e.stopPropagation(); c.open() }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); c.open() } }}>🎟️</span>
  )}</>
}

/** Legend line for the ticket next to names. Shows only while someone is beating Buster. Tap it for the Buster rules. */
export function TicketKey({ rows }: { rows: { player_id: string }[] }) {
  const c = useContext(BusterCtx)
  if (!c.id || !rows.some((r) => c.beats(r.player_id))) return null
  return <button type="button" className="bb-key link-like" onClick={c.open}><span aria-hidden="true">🎟️</span> = beating Buster, in the prize drawing</button>
}

/** One line for the signed-in player, e.g. under "You're 4th with $230". */
export function YouVsBuster({ me, rows }: { me: string; rows: Standing[] }) {
  const c = useContext(BusterCtx)
  const b = rows.find((r) => r.player_id === c.id), r = rows.find((x) => x.player_id === me)
  if (!b || !r || r.disqualified || me === c.id) return null
  const d = Number(b.bankroll) - Number(r.bankroll)
  return (
    <p className={'bb-you' + (c.beats(me) ? ' on' : '')}>
      {c.beats(me) ? <>🎟️ You're beating Buster. Stay ahead to be in the prize drawing.</>
        : d === 0 ? <>You're tied with Buster. Get ahead of him to be in the prize drawing.</>
        : <>Buster is {money(d)} ahead of you. Beat him to be in the prize drawing.</>}
    </p>
  )
}

type Note = { id: number; game_id: number; action: string; reasoning: string; created_at: string; games?: { away_team: string; home_team: string } | null }

function BusterRules({ id, bank, n, onClose }: { id: string; bank: number; n: number; onClose: () => void }) {
  // His reasoning for each game. The database only shows a note once that game has kicked off
  // (commissioners who can see every bet see them right away).
  const [notes, setNotes] = useState<Note[] | null>(null)
  useEffect(() => {
    supabase.from('bot_bet_log').select('id, game_id, action, reasoning, created_at, games(away_team, home_team)')
      .eq('player_id', id).order('created_at', { ascending: false }).limit(12)
      .then(({ data }) => setNotes(((data as unknown as Note[]) ?? []).filter((x) => x.action !== 'error').slice(0, 8)))
  }, [id])
  return (
    <Sheet title="Beat Buster and be entered for a prize!" onClose={onClose}>
      <div className="bb-rules">
        <p><b>Buster</b> is the house bot. He plays by the same rules as everyone: same $200 start, same round minimums and penalties, no hedging, and bets lock approximately 5 minutes before kickoff.</p>
        <p>He plays to win. Right before each game he looks at the standings and at the bets everyone can already see on games that have kicked off, then decides how much to risk and which side to take. Like you, he can't see anyone's bet on a game that hasn't started.</p>
        <h3>How to beat him</h3>
        <ul>
          <li>Finish the Super Bowl with more money than Buster, or</li>
          <li>Don't bust before he does.</li>
        </ul>
        <p>Everyone who beats Buster gets an entry into a drawing for a cash prize. 🎟️ marks who's beating him right now.</p>
        {notes && notes.length > 0 && <>
          <h3>Buster's thinking</h3>
          <ul className="bb-notes">
            {notes.map((x) => (
              <li key={x.id}>
                {x.games && <b>{x.games.away_team} at {x.games.home_team}: </b>}
                {x.action === 'skip' ? 'No bet. ' : ''}{x.reasoning}
              </li>
            ))}
          </ul>
        </>}
        <p className="muted small">Buster has {money(bank)}. {n === 1 ? '1 player is' : `${n} players are`} beating him. Tap the arrow on his row to see his bets once his games kick off. His thinking shows here once each game kicks off.</p>
      </div>
    </Sheet>
  )
}
