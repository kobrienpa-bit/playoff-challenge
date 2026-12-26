import { useCallback, useEffect, useMemo, useState } from 'react'
import { errText, supabase } from '../supabase'
import { ask } from '../confirm'
import type { PoolData } from '../data'
import type { Bet, BetType, Game, Pick, Player, Round, Standing } from '../types'
import TryBet from '../TryBet'
import { Roll } from '../slot'
import { BetTicket, type Ticket } from '../anim'
import '../summary.css'
import '../teams.css'
import { Matchup, TeamText } from '../teams'
import { betLabel, countdown, effectiveStatus, isOpen, kickoffText, line, matchup, money } from '../format'

type Selection = { game: Game; type: BetType; pick: Pick }

export default function PlaceBets({ data, me }: { data: PoolData; me: Player }) {
  const [myBets, setMyBets] = useState<Bet[]>([])
  const [available, setAvailable] = useState<number | null>(null)
  const [bankroll, setBankroll] = useState<number | null>(null)
  const [standings, setStandings] = useState<Standing[]>([])
  const [sel, setSel] = useState<Selection | null>(null)
  const [amount, setAmount] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // The confirmation for a bet just placed, shown inside that game's card.
  const [placed, setPlaced] = useState<{ gameId: number; text: string } | null>(null)
  // The bet slip that prints and gets stamped right after a bet goes in.
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const closeTicket = useCallback(() => setTicket(null), [])
  const [busy, setBusy] = useState(false)
  // The bet being changed, if any: it is cancelled and replaced when the new one is placed.
  const [editing, setEditing] = useState<Bet | null>(null)
  // Re-render every second so countdowns tick and games close right at kickoff.
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  async function loadMine() {
    const [b, s] = await Promise.all([
      supabase.from('bets').select('*').eq('player_id', me.id).order('created_at'),
      supabase.rpc('get_standings'),
    ])
    const mine: Bet[] = b.data ?? []
    setMyBets(mine)
    // Standings only counts bets on games that have kicked off, so add up all of our own open bets here.
    const rows = (s.data as Standing[] | null) ?? []
    setStandings(rows)
    const row = rows.find((r) => r.player_id === me.id)
    const riding = mine.filter((x) => x.result === 'pending').reduce((t, x) => t + Number(x.amount), 0)
    if (row) { setAvailable(Number(row.bankroll) - riding); setBankroll(Number(row.bankroll)) }
  }
  useEffect(() => { loadMine() }, [data.version]) // eslint-disable-line react-hooks/exhaustive-deps

  // Arriving from a tapped bet on My bets (#/bet/<game id>/<bet id>): open that bet for changing, once it has loaded.
  const [wantEdit, setWantEdit] = useState<number | null>(() => {
    const m = window.location.hash.match(/^#\/bet\/\d+\/(\d+)/)
    return m ? Number(m[1]) : null
  })
  useEffect(() => {
    if (wantEdit === null || !myBets.length) return
    const b = myBets.find((x) => x.id === wantEdit && x.result === 'pending')
    const g = b && data.games.find((x) => x.id === b.game_id)
    if (b && g && isOpen(g)) startChange(b, g)
    setWantEdit(null)
  }, [wantEdit, myBets, data.games]) // eslint-disable-line react-hooks/exhaustive-deps

  // Arriving from "Bet on this game" on Standings (#/bet/<game id>): scroll to that game and flash it once.
  useEffect(() => {
    const m = window.location.hash.match(/^#\/bet\/(\d+)/)
    if (!m) return
    const t = setTimeout(() => {
      const el = document.getElementById('game-' + m[1])
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      el.classList.add('flash')
      setTimeout(() => el.classList.remove('flash'), 1600)
      history.replaceState(null, '', '#/bet')
    }, 150)
    return () => clearTimeout(t)
  }, [data.games.length])

  // Show rounds that still have games to bet on, plus games that are locked but not final.
  // Drafts (which only commissioners can load) aren't released yet, so they never show here.
  const upcoming = data.games.filter((g) => g.status !== 'final' && g.status !== 'draft')
  const byRound = useMemo(() => {
    const m = new Map<number, Game[]>()
    for (const g of upcoming) m.set(g.round_id, [...(m.get(g.round_id) ?? []), g])
    return data.rounds.filter((r) => m.has(r.id)).map((r) => ({ round: r, games: m.get(r.id)! }))
  }, [upcoming, data.rounds])

  const round = sel ? data.rounds.find((r) => r.id === sel.game.round_id) : undefined

  // The round minimum applies to all of a player's bets in the round combined.
  const roundTotal = (roundId: number) =>
    myBets.filter((b) => b.result !== 'void' && data.games.find((g) => g.id === b.game_id)?.round_id === roundId)
      .reduce((s, b) => s + Number(b.amount), 0)
  // While changing a bet, its money counts as available again and stops counting toward the minimum.
  const freed = editing ? Number(editing.amount) : 0
  const stillNeeded = (r: Round) => Math.max(Number(r.min_bet) - roundTotal(r.id) + (editing && sel?.game.round_id === r.id ? freed : 0), 0)
  const avail = available === null ? null : available + freed
  const isLastChance = (r: Round, gameId: number) =>
    !data.games.some((g) => g.round_id === r.id && g.id !== gameId && isOpen(g))
  const mustGoAllIn = round && avail !== null && avail > 0 && avail < stillNeeded(round)

  function choose(game: Game, type: BetType, pick: Pick) {
    // Tapping the side that's already picked closes the amount panel.
    if (!editing && sel && sel.game.id === game.id && sel.type === type && sel.pick === pick) { closeSlip(); return }
    setMsg(null)
    setPlaced(null)
    if (editing && editing.game_id !== game.id) setEditing(null)
    setSel({ game, type, pick })
    const r = data.rounds.find((x) => x.id === game.round_id)
    if (editing && editing.game_id === game.id) return
    setAmount(r && available !== null && available > 0 && available < stillNeeded(r) ? String(available) : '')
  }

  function startChange(b: Bet, g: Game) {
    setMsg(null)
    setPlaced(null)
    setEditing(b)
    setSel({ game: g, type: b.bet_type, pick: b.pick })
    setAmount(String(Number(b.amount)))
  }

  function closeSlip() {
    setSel(null)
    setEditing(null)
  }

  // Check the obvious rules before sending, so mistakes show up instantly.
  function precheck(r: Round, amt: number): string | null {
    if (!amt || amt <= 0) return 'Enter an amount.'
    if (avail === null) return null
    if (avail <= 0) return 'You have no money left to bet.'
    if (amt > avail) return `You only have ${money(avail)} available.`
    const need = stillNeeded(r)
    if (need > 0 && avail < need && amt !== avail)
      return `You have less than the ${money(r.min_bet)} round minimum, so you must bet everything you have left (${money(avail)}).`
    if (need > 0 && avail >= need && amt < need && isLastChance(r, sel!.game.id))
      return `This is the last game you can bet on in the ${r.name}. Your bets this round need to add up to at least ${money(r.min_bet)}, so bet at least ${money(need)} here.`
    const other = myBets.find((b) => b.game_id === sel!.game.id && b.bet_type === sel!.type && b.pick !== sel!.pick && b.result !== 'void' && b.id !== editing?.id)
    if (other) return 'No hedging: you already have the other side of this line.'
    return null
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!sel || !round) return
    const amt = Number(amount)
    const problem = precheck(round, amt)
    if (problem) return setMsg({ ok: false, text: problem })
    const old = editing
    // Betting the same side again: ask first, since it adds to the bet already there.
    const same = old ? undefined : myBets.find((b) => b.game_id === sel.game.id && b.bet_type === sel.type && b.pick === sel.pick && b.result === 'pending')
    if (same) {
      const moved = Number(same.line) !== lineNow(sel)
      const ok = await ask(moved ? {
        title: 'Place a second bet?',
        body: `You already have ${money(same.amount)} on ${betLabel(same, sel.game)}. The line has moved since then, so this would be a separate ${money(amt)} bet on ${pickText(sel)}.`,
        confirmLabel: `Bet ${money(amt)} more`,
        cancelLabel: 'Don\'t bet',
      } : {
        title: `Add ${money(amt)} to your bet?`,
        body: `You already have ${money(same.amount)} on ${pickText(sel)}. This adds ${money(amt)} to it, making it one ${money(Number(same.amount) + amt)} bet.`,
        confirmLabel: `Add ${money(amt)}`,
        cancelLabel: 'Don\'t add',
      })
      if (!ok) return
    }
    setBusy(true)
    if (old) {
      // Changing a bet: take the old one back first, then place the new one.
      const c = await supabase.rpc('cancel_bet', { p_bet: old.id })
      if (c.error) { setBusy(false); return setMsg({ ok: false, text: errText(c.error) }) }
    }
    const { data: made, error } = await supabase.rpc('place_bet', { p_game: sel.game.id, p_type: sel.type, p_pick: sel.pick, p_amount: amt })
    if (error && old) {
      // Put the original bet back so a failed change never loses it.
      await supabase.rpc('place_bet', { p_game: old.game_id, p_type: old.bet_type, p_pick: old.pick, p_amount: Number(old.amount) })
    }
    setBusy(false)
    if (error) { loadMine(); return setMsg({ ok: false, text: errText(error) + (old ? ' Your original bet is unchanged.' : '') }) }
    setMsg(null)
    const total = Number((made as Bet | null)?.amount ?? amt)
    setPlaced({ gameId: sel.game.id, text: !old && total > amt
      ? `Added ${money(amt)}: your bet on ${pickText(sel)} is now ${money(total)}.`
      : `${old ? 'Bet changed' : 'Bet placed'}: ${pickText(sel)} for ${money(amt)}.` })
    setTicket({ stamp: old ? 'BET CHANGED' : total > amt ? 'BET ADDED' : 'BET PLACED', pick: pickText(sel), game: matchup(sel.game), amount: money(total) })
    setSel(null)
    setEditing(null)
    setAmount('')
    loadMine()
  }

  async function cancel(b: Bet) {
    const g = data.games.find((x) => x.id === b.game_id)
    const ok = await ask({
      title: `Cancel your ${money(b.amount)} bet?`,
      body: `${betLabel(b, g)}${g ? ` (${matchup(g)})` : ''}. The money goes back to your available balance.`,
      confirmLabel: 'Cancel bet',
      cancelLabel: 'Keep bet',
      danger: true,
    })
    if (!ok) return
    const { error } = await supabase.rpc('cancel_bet', { p_bet: b.id })
    if (error) setMsg({ ok: false, text: errText(error) })
    loadMine()
  }

  if (me.disqualified) return <div className="card">You've been disqualified, so betting is closed for you.</div>

  // Quick amounts for the bet slip: the usual sizes, what the round still needs, and everything.
  const chips = (r: Round) => {
    if (avail === null || avail <= 0) return []
    const need = stillNeeded(r)
    const xs = [10, 25, 50, 100].filter((a) => a < avail)
    if (need > 0 && need < avail && !xs.includes(need)) xs.push(need)
    return [...xs.sort((a, b) => a - b).map((a) => ({ label: money(a), value: a })), { label: 'All in', value: avail }]
  }

  const pickButton = (g: Game, t: BetType, p: Pick, label: string, mine: Bet[], team?: string) => {
    const has = mine.some((b) => b.bet_type === t && b.pick === p && b.result !== 'void')
    const on = sel?.game.id === g.id && sel.type === t && sel.pick === p
    return (
      <button className={'pick' + (on ? ' on' : '') + (has ? ' mine' : '')} aria-pressed={on} onClick={() => choose(g, t, p)}>
        {has && <span className="tick" aria-label="your bet">✓ </span>}<TeamText team={team}>{label}</TeamText>
      </button>
    )
  }

  return (
    <>
      <BetTicket t={ticket} onDone={closeTicket} />
      <div className="card balance-card">
        <div className="balance">
          <span>Available to bet</span>
          <b>{available === null ? '…' : <Roll text={money(available)} />}</b>
        </div>
        {bankroll !== null && available !== null && bankroll !== available && (
          // Standings shows the whole bankroll, so say where the difference is.
          <p className="muted small balance-why">{money(bankroll)} bankroll, with {money(bankroll - available)} riding on bets that haven't been settled.</p>
        )}
        <TryBet rows={standings} me={me} />
      </div>

      {msg && !msg.ok && !sel && <div className="card error">{msg.text}</div>}

      {byRound.length === 0 && <div className="card muted">No lines are out right now. Kevin usually posts them the afternoon before or the morning of the games.</div>}

      {byRound.map(({ round: r, games }) => {
        const bet = roundTotal(r.id)
        const met = bet >= Number(r.min_bet)
        const openGames = games.filter((g) => isOpen(g))
        const closed = games.filter((g) => !isOpen(g))
        return (
          <section key={r.id}>
            <h2 className="round-title">{r.name}</h2>
            <div className={'round-min' + (met ? ' met' : ' due')}>
              <div className="round-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (bet / Number(r.min_bet)) * 100)}%` }} /></div>
              <span>{met
                ? <>✓ Round minimum met: you've bet {money(bet)} (minimum {money(r.min_bet)})</>
                : <><b>{money(Number(r.min_bet) - bet)} to go</b> to reach the {money(r.min_bet)} round minimum{r.disqualify_on_miss ? ' (or you’re disqualified)' : Number(r.missed_penalty) > 0 ? ` (or a ${money(r.missed_penalty)} penalty)` : ''}</>}</span>
            </div>
            {closed.length > 0 && (
              <details className="card closed-games">
                <summary>
                  <span className="live-chip"><span className="live-dot" aria-hidden="true" />LIVE</span>
                  <span>{closed.length} game{closed.length > 1 ? 's' : ''} in progress, betting closed</span>
                  {(() => {
                    const riding = myBets.filter((b) => b.result === 'pending' && closed.some((g) => g.id === b.game_id)).reduce((t, b) => t + Number(b.amount), 0)
                    return riding > 0 ? <span className="riding">you have {money(riding)} riding</span> : null
                  })()}
                  <span className="chev closed-chev" aria-hidden="true" />
                </summary>
                {closed.map((g) => {
                  const mine = myBets.filter((b) => b.game_id === g.id)
                  return (
                    <div key={g.id} className="closed-game">
                      <div className="game-head"><b><Matchup g={g} /></b><span className="muted small">{kickoffText(g.kickoff)}</span></div>
                      {mine.length > 0
                        ? <ul className="mine">{mine.map((b) => <li key={b.id}>Your bet: {betLabel(b, g)} for <b>{money(b.amount)}</b></li>)}</ul>
                        : effectiveStatus(g) === 'locked' && <p className="muted small">You didn't bet on this game.</p>}
                    </div>
                  )
                })}
              </details>
            )}
            {openGames.map((g) => {
              const mine = myBets.filter((b) => b.game_id === g.id)
              return (
                <div key={g.id} id={'game-' + g.id} className="card game">
                  <div className="game-head">
                    <b><Matchup g={g} /></b>
                    <span className="muted small">{kickoffText(g.kickoff)}</span>
                  </div>
                  <div className={'lock-timer' + (new Date(g.kickoff).getTime() - now < 3600_000 ? ' soon' : '')}>
                    Betting locks in <b>{countdown(g.kickoff, now)}</b>
                  </div>
                  {g.spread !== null && (
                    <>
                      <div className="pick-label">Spread <span className="muted">· who covers</span></div>
                      <div className="picks">
                        {pickButton(g, 'spread', 'away', `${g.away_team} ${line(-g.spread)}`, mine, g.away_team)}
                        {pickButton(g, 'spread', 'home', `${g.home_team} ${line(g.spread)}`, mine, g.home_team)}
                      </div>
                    </>
                  )}
                  {g.total !== null && (
                    <>
                      <div className="pick-label">Total points <span className="muted">· both teams combined</span></div>
                      <div className="picks">
                        {pickButton(g, 'total', 'over', `Over ${Number(g.total)}`, mine)}
                        {pickButton(g, 'total', 'under', `Under ${Number(g.total)}`, mine)}
                      </div>
                    </>
                  )}
                  {sel?.game.id === g.id && (
                    <form className="slip" onSubmit={submit}>
                      <div><b>{pickText(sel)}</b>{editing && <span className="muted small"> · replaces your {money(editing.amount)} bet on {betLabel(editing, g)}</span>}</div>
                      {editing && editing.bet_type === sel.type && Number(editing.line) !== (sel.type === 'total' ? Number(g.total) : sel.pick === 'home' ? Number(g.spread) : -Number(g.spread)) && (
                        <p className="muted small">The line has moved since you bet, so the new bet is at today's line.</p>
                      )}
                      {!mustGoAllIn && (
                        <div className="chips">
                          {chips(r).map((c) => (
                            <button type="button" key={c.label} className={'chip' + (Number(amount) === c.value ? ' on' : '')} onClick={() => setAmount(String(c.value))}>{c.label}</button>
                          ))}
                        </div>
                      )}
                      <div className="row">
                        <span className="dollar">$</span>
                        <input inputMode="decimal" autoFocus value={amount} placeholder={String(stillNeeded(r) || '')} aria-label="Amount"
                          readOnly={Boolean(mustGoAllIn)} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
                        <button className="primary" disabled={busy}>{busy ? (editing ? 'Changing…' : 'Placing…') : editing ? 'Change bet' : 'Place bet'}</button>
                        <button type="button" className="link" onClick={closeSlip}>{editing ? 'Keep bet' : 'Cancel'}</button>
                      </div>
                      {Number(amount) > 0 && <p className="slip-pays small">Even money: wins <b>{money(Number(amount))}</b>, so you'd get {money(Number(amount) * 2)} back.</p>}
                      {msg && !msg.ok && <p className="error small">{msg.text}</p>}
                      {mustGoAllIn && <p className="muted small">You're under the minimum, so this bet has to be everything you have left.</p>}
                    </form>
                  )}
                  {placed?.gameId === g.id && (
                    <div className="placed" role="status"><span className="placed-check" aria-hidden="true">✓</span>{placed.text}</div>
                  )}
                  {mine.length > 0 && (
                    <ul className="mine">
                      {mine.map((b) => (
                        <li key={b.id}>
                          <span>Your bet: {betLabel(b, g)} for <b>{money(b.amount)}</b></span>
                          <span className="mine-actions">
                            <button className="small-btn" onClick={() => startChange(b, g)}>Change</button>
                            <button className="small-btn" onClick={() => cancel(b)}>Cancel bet</button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
    </>
  )
}

/** Today's line for the chosen side, from that side's point of view. */
function lineNow(s: Selection) {
  return s.type === 'total' ? Number(s.game.total) : s.pick === 'home' ? Number(s.game.spread) : -Number(s.game.spread)
}

function pickText(s: Selection) {
  const g = s.game
  if (s.type === 'total') return `${s.pick === 'over' ? 'Over' : 'Under'} ${Number(g.total)} (${matchup(g)})`
  const team = s.pick === 'home' ? g.home_team : g.away_team
  const l = s.pick === 'home' ? Number(g.spread) : -Number(g.spread)
  return `${team} ${line(l)}`
}
