import { useEffect, useState } from 'react'
import { AlertsSettings } from '../alerts'
import { MonikerSettings } from '../names'
import { supabase } from '../supabase'
import type { PoolData } from '../data'
import type { Adjustment, Bet, Player, Standing } from '../types'
import { betLabel, betStatus, hasStarted, isOpen, matchup, money, signedMoney } from '../format'
import '../r9.css'
import { Roll } from '../slot'
import { Jackpot } from '../anim'

export default function MyBets({ data, me, onSignOut }: { data: PoolData; me: Player; onSignOut: () => void }) {
  const [bets, setBets] = useState<Bet[]>([])
  const [adj, setAdj] = useState<Adjustment[]>([])
  const [bank, setBank] = useState<number | null>(null)

  useEffect(() => {
    supabase.from('bets').select('*').eq('player_id', me.id).order('created_at', { ascending: false }).then(({ data }) => setBets(data ?? []))
    supabase.rpc('get_standings').then(({ data }) => {
      const row = ((data as Standing[] | null) ?? []).find((r) => r.player_id === me.id)
      setBank(row ? Number(row.bankroll) : null)
    })
    supabase.from('adjustments').select('*').eq('player_id', me.id).order('created_at', { ascending: false }).then(({ data }) => setAdj(data ?? []))
  }, [data.version, me.id])

  const game = (id: number) => data.games.find((g) => g.id === id)
  // Live first, then games still to come, then finished ones.
  const started = (b: Bet) => { const g = game(b.game_id); return !g || hasStarted(g) }
  const live = bets.filter((b) => b.result === 'pending' && started(b))
  const upcoming = bets.filter((b) => b.result === 'pending' && !started(b))
  const settled = bets.filter((b) => b.result !== 'pending')
  const riding = [...live, ...upcoming].reduce((t, b) => t + Number(b.amount), 0)
  // Settled bets by round, newest round first; earlier rounds fold away as the playoffs go on.
  const roundOf = (b: Bet) => game(b.game_id)?.round_id ?? 0
  const settledRounds = data.rounds.filter((r) => settled.some((b) => roundOf(b) === r.id)).sort((a, b) => b.sort_order - a.sort_order)
  const groups = [
    { key: 'live', title: 'In progress', list: live },
    { key: 'upcoming', title: 'Upcoming', list: upcoming },
    { key: 'settled', title: 'Settled', list: settled },
  ]

  return (
    <>
      <Jackpot bets={bets} playerId={me.id} />
      {bank !== null && (
        <section className="card my-bank">
          <div className="balance"><span>Bankroll</span><b><Roll text={money(bank)} /></b></div>
          <p className="muted small">{riding > 0 ? `${money(riding)} riding on open bets, ${money(bank - riding)} available to bet.` : 'Nothing riding right now.'}</p>
        </section>
      )}
      {bets.length === 0 && <section className="card"><h2>My bets</h2><p className="muted">No bets yet.</p></section>}
      {groups.map(({ key, title, list }) => list.length > 0 && (
        <section key={key} className="card">
          <div className="spread-row">
            <h2>{title}</h2>
            <span className="muted small">{key === 'live' && <span className="live-chip"><span className="live-dot" aria-hidden="true" />LIVE</span>}{key === 'settled'
              ? `Net ${signedMoney(list.reduce((t, b) => t + Number(b.net ?? 0), 0))}`
              : `${money(list.reduce((t, b) => t + Number(b.amount), 0))} riding`}</span>
          </div>
          {key === 'upcoming' && list.some((b) => { const g = game(b.game_id); return g && isOpen(g) }) && <p className="muted small my-tap-hint">Tap a bet to change or cancel it.</p>}
          {key === 'settled' && settledRounds.length > 1
            ? settledRounds.map((r, i) => {
              const inRound = list.filter((b) => roundOf(b) === r.id)
              const head = <>{r.name}<span className="muted small">Net {signedMoney(inRound.reduce((t, b) => t + Number(b.net ?? 0), 0))}</span></>
              return i === 0
                ? <div key={r.id} className="my-round"><h3 className="my-round-head">{head}</h3>{rowsOf(inRound, key)}</div>
                : <details key={r.id} className="my-round"><summary className="my-round-head">{head}<span className="chev" aria-hidden="true" /></summary>{rowsOf(inRound, key)}</details>
            })
            : rowsOf(list, key)}
        </section>
      ))}
      {adj.length > 0 && (
        <section className="card">
          <h2>Penalties and adjustments</h2>
          <ul className="list">
            {adj.map((a) => (
              <li key={a.id}><span>{a.reason}</span><span className="num">{signedMoney(a.amount)}</span></li>
            ))}
          </ul>
        </section>
      )}
      <MonikerSettings me={me} onSaved={data.reload} />
      <AlertsSettings playerId={me.id} />
      <div className="signout-row">
        <span className="muted small">Signed in as {me.display_name}</span>
        <button className="link" onClick={onSignOut}>Sign out</button>
      </div>
    </>
  )

  function rowsOf(list: Bet[], key: string) {
    return (
          <ul className="list">
            {list.map((b) => {
              const g = game(b.game_id)
              const st = betStatus(b, g)
              // A bet on a game that is still open goes to the Bet tab, opened for changing.
              const edit = key === 'upcoming' && g && isOpen(g)
              const Row = edit ? 'a' : 'div'
              return (
                <li key={b.id} className={'bet ' + b.result + (edit ? ' tap' : '')}>
                  <Row className="my-row" {...(edit ? { href: `#/bet/${g.id}/${b.id}`, 'aria-label': `Change your ${money(b.amount)} bet on ${betLabel(b, g)}, ${matchup(g)}` } : {})}>
                  <div>
                    <b>{betLabel(b, g)}</b> <span className="muted small">{g && matchup(g)}</span>
                    {g?.status === 'final' && <div className="muted small">Final: {g.away_team} {g.away_score}, {g.home_team} {g.home_score}</div>}
                    {b.line_move_id && b.result === 'void' && <div className="muted small">The line moved, so this bet was cancelled and your money is back.{g && isOpen(g) && <> <a href="#/bet">Bet the new line</a></>}</div>}
                  </div>
                  <div className="num">
                    {money(b.amount)}
                    {key === 'live'
                      ? <div className="small up">wins {signedMoney(Number(b.amount))}</div>
                      : <div className={'small ' + st.cls}>{st.text}{b.result !== 'pending' && b.result !== 'void' && ` ${signedMoney(b.net)}`}</div>}
                  </div>
                  {edit && <span className="my-go" aria-hidden="true">›</span>}
                  </Row>
                </li>
              )
            })}
          </ul>
    )
  }
}
