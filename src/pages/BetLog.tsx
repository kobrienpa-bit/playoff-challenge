import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../supabase'
import '../whatif.css'
import '../liveScores.css'
import '../r8.css'
import '../ledboard.css'
import type { PoolData } from '../data'
import type { Bet, Game, Player, Standing } from '../types'
import { betLabel, hasStarted, kickoffText, line, money, signedMoney } from '../format'
import { betNow, nowChip, useLiveScores, type LiveScore } from '../liveScores'
import { rankLabel } from '../rank'
import { Tally, finalScore } from '../whoBet'
import '../teams.css'
import { Matchup } from '../teams'

type Sort = 'standings' | 'az' | 'live'
/** Pools bigger than this get a pinned row for you and a "Show all" cut. The sort switch always shows. */
const BIG = 12

/** Everyone's bets, shown once a game has kicked off (open bets stay private until then). */
export default function BetLog({ data, me }: { data: PoolData; me: Player }) {
  const [bets, setBets] = useState<Bet[]>([])
  const [rows, setRows] = useState<Standing[]>([])
  const [view, setView] = useState<'game' | 'player'>('game')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('standings')
  const [all, setAll] = useState(false)
  // Re-check twice a minute so a game moves from Coming up to Live by itself at kickoff.
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    supabase.from('bets').select('*').order('created_at').then(({ data }) => setBets(data ?? []))
    // Same order as the Standings page; ties are listed by name.
    supabase.rpc('get_standings').then(({ data }) => setRows(((data as Standing[]) ?? []).slice().sort((a, b) =>
      Number(a.disqualified) - Number(b.disqualified) || Number(b.bankroll) - Number(a.bankroll) || Number(a.rank ?? 0) - Number(b.rank ?? 0) || a.display_name.localeCompare(b.display_name))))
  }, [data.version])

  const game = (id: number) => data.games.find((g) => g.id === id)
  // Commissioners can read every bet, so hide other players' bets on games that haven't kicked off here too.
  const visible = useMemo(() => bets.filter((b) => {
    const g = data.games.find((x) => x.id === b.game_id)
    return b.player_id === me.id || (g !== undefined && hasStarted(g, now))
  }), [bets, data.games, me.id, now])

  const games = data.games.filter((g) => g.status !== 'draft')
  const live = games.filter((g) => hasStarted(g, now) && g.status !== 'final').sort((a, b) => a.kickoff.localeCompare(b.kickoff))
  const upcoming = games.filter((g) => !hasStarted(g, now)).sort((a, b) => a.kickoff.localeCompare(b.kickoff))
  const finished = games.filter((g) => g.status === 'final').sort((a, b) => b.kickoff.localeCompare(a.kickoff))
  const { scores } = useLiveScores(live.map((g) => g.id).join(','))
  // Find a player only shows (and only applies) in By player.
  const needle = view === 'player' ? q.trim().toLowerCase() : ''

  const players = (
    <Players rows={rows} bets={visible} game={game} me={me} scores={scores} now={now} needle={needle}
      sort={live.length ? sort : sort === 'live' ? 'standings' : sort} setSort={setSort} canLive={live.length > 0} all={all} setAll={setAll} />
  )

  return (
    <>
      <section className="card log-head">
        <div className="spread-row">
          <h2>Bet log</h2>
          <div className="seg">
            <button className={view === 'game' ? 'on' : ''} aria-pressed={view === 'game'} onClick={() => setView('game')}>By game</button>
            <button className={view === 'player' ? 'on' : ''} aria-pressed={view === 'player'} onClick={() => setView('player')}>By player</button>
          </div>
        </div>
        <div className="log-crawl" aria-hidden="true"><span>BET LOG ▲ EVERY BET SHOWS AT KICKOFF ▲ {view === 'game' ? 'TAP A GAME BELOW TO SEE WHO BET ON WHAT' : 'TAP A PLAYER BELOW TO SEE THEIR BET HISTORY'} ▲</span></div>
        {view === 'player' && <input className="log-search" type="search" placeholder="Find a player" aria-label="Find a player" value={q} onChange={(e) => setQ(e.target.value)} />}
      </section>

      {view === 'player' ? players : (
        <>
          {live.length > 0 && <h3 className="log-sec">Live now</h3>}
          {live.map((g) => {
            const s = scores.get(g.id)
            const gb = visible.filter((b) => b.game_id === g.id && b.result !== 'void')
            return (
              <section key={g.id} className="card log-card">
                <div className="spread-row">
                  <h3 className="log-game"><span><Matchup g={g} /></span></h3>
                  <span className="live-chip"><span className="live-dot" aria-hidden="true" />LIVE</span>
                </div>
                {s && <p className="muted small log-score">{g.away_team} {s.away_score}, {g.home_team} {s.home_score} · {s.state === 'post' ? 'Final' : s.detail}</p>}
                {gb.length ? <Tally g={g} bets={gb} rows={rows} me={me} score={s} /> : <p className="muted">No bets on this game.</p>}
              </section>
            )
          })}

          {upcoming.length > 0 && <h3 className="log-sec">Coming up</h3>}
          {upcoming.length > 0 && (
            <section className="card log-up">
              {upcoming.map((g) => {
                const mine = visible.filter((b) => b.game_id === g.id && b.player_id === me.id && b.result !== 'void')
                return (
                  <div key={g.id} className="log-up-row">
                    <div className="spread-row"><b><Matchup g={g} /></b><span className="muted small">{kickoffText(g.kickoff)}</span></div>
                    {mine.length > 0 && <div className="small">Yours: {mine.map((b) => `${betLabel(b, g)} · ${money(b.amount)}`).join(', ')}</div>}
                  </div>
                )
              })}
              <p className="muted small log-lock">🔒 Everyone else's bets show here once each game kicks off.</p>
            </section>
          )}

          {finished.length > 0 && <h3 className="log-sec">Finished</h3>}
          {finished.map((g) => <Finished key={g.id} g={g} bets={visible} rows={rows} me={me} />)}

          {games.length === 0 && <p className="card muted">No games yet.</p>}
        </>
      )}
    </>
  )
}

/** The side of each posted line that won, e.g. "Packers -3" and "Under 44.5". */
function winners(g: Game, s: LiveScore) {
  const out: { text: string; team: string | null }[] = []
  if (g.spread !== null) {
    const m = s.home_score - s.away_score + Number(g.spread)
    out.push(m === 0 ? { text: 'Spread push', team: null } : m > 0 ? { text: `${g.home_team} ${line(Number(g.spread))}`, team: g.home_team } : { text: `${g.away_team} ${line(-Number(g.spread))}`, team: g.away_team })
  }
  if (g.total !== null) {
    const pts = s.home_score + s.away_score, t = Number(g.total)
    out.push({ text: pts === t ? 'Total push' : pts > t ? `Over ${t}` : `Under ${t}`, team: null })
  }
  return out
}

/** A finished game folded to its result; opening it shows who won and lost on each line. */
function Finished({ g, bets, rows, me }: { g: Game; bets: Bet[]; rows: Standing[]; me: Player }) {
  const gb = bets.filter((b) => b.game_id === g.id && b.result !== 'void')
  const s = finalScore(g)
  const settled = gb.filter((b) => b.result !== 'pending')
  const won = settled.filter((b) => b.result === 'win').length
  const mine = gb.filter((b) => b.player_id === me.id)
  return (
    <details className="card log-card log-fin">
      <summary>
        <div className="log-fin-top"><h3 className="log-game"><span><Matchup g={g} /></span></h3><span className="chev" aria-hidden="true" /></div>
        <div className="muted small">
          {s ? `Final: ${g.away_team} ${s.away_score}, ${g.home_team} ${s.home_score}` : 'Final'}
          {gb.length === 0 ? ' · no bets' : settled.length < gb.length ? ' · bets settling' : ` · ${won} of ${gb.length} bet${gb.length > 1 ? 's' : ''} won`}
        </div>
        {s && <div className="log-chips">{winners(g, s).map((c) => <span key={c.text} className="log-chip">✓ {c.text}</span>)}</div>}
        {mine.map((b) => <div key={b.id} className="log-you">You: {betLabel(b, g)} · <Outcome b={b} /></div>)}
      </summary>
      {gb.length > 0 && <Tally g={g} bets={gb} rows={rows} me={me} score={s} />}
      {gb.length > 0 && <p className="muted small">Tap a side to see everyone on it.</p>}
    </details>
  )
}

/** Won +$50 / Lost -$40 / Push, or how a bet on a live game stands right now. */
function Outcome({ b, score }: { b: Bet; score?: LiveScore }) {
  if (b.result === 'win') return <span className="ls-chip w">Won {signedMoney(b.net)}</span>
  if (b.result === 'loss') return <span className="ls-chip l">Lost {signedMoney(b.net)}</span>
  if (b.result === 'push') return <span className="ls-chip">Push</span>
  if (b.result === 'void') return <span className="ls-chip">Void</span>
  if (!score) return null
  const c = nowChip(betNow(b, score))
  return <span className={c.cls}>{c.text}</span>
}

function Players({ rows, bets, game, me, scores, now, needle, sort, setSort, canLive, all, setAll }: {
  rows: Standing[]; bets: Bet[]; game: (id: number) => Game | undefined; me: Player; scores: Map<number, LiveScore>; now: number
  needle: string; sort: Sort; setSort: (s: Sort) => void; canLive: boolean; all: boolean; setAll: (b: boolean) => void
}) {
  // Money on games in progress. Bets on games that haven't kicked off never count, not even your own.
  const liveUsd = (id: string) => bets.filter((b) => {
    const g = game(b.game_id)
    return b.player_id === id && b.result === 'pending' && g !== undefined && hasStarted(g, now) && g.status !== 'final'
  }).reduce((t, b) => t + Number(b.amount), 0)
  const ranks = rows.map((r) => (r.rank == null ? null : Number(r.rank)))
  const order = new Map(rows.map((r, i) => [r.player_id, i]))
  let list = rows.slice()
  if (sort === 'az') list.sort((a, b) => a.display_name.localeCompare(b.display_name))
  if (sort === 'live') list.sort((a, b) => liveUsd(b.player_id) - liveUsd(a.player_id) || order.get(a.player_id)! - order.get(b.player_id)!)
  if (needle) list = list.filter((r) => r.display_name.toLowerCase().split(/\s+/).some((w) => w.startsWith(needle)) || r.display_name.toLowerCase().includes(needle))
  const big = rows.length > BIG
  const mine = rows.find((r) => r.player_id === me.id)
  const shown = needle || !big || all ? list : list.slice(0, BIG)

  const row = (r: Standing, pinned = false): ReactNode => {
    const isMe = r.player_id === me.id
    const usd = liveUsd(r.player_id)
    return (
      <details key={(pinned ? 'pin-' : '') + r.player_id} className={'log-p' + (isMe ? ' me' : '') + (pinned ? ' pinned' : '')} open={Boolean(needle) || undefined}>
        <summary>
          <span className="log-rank">{r.disqualified || r.rank == null ? '—' : rankLabel(Number(r.rank), ranks)}</span>
          <span className="log-pname">
            <b>{r.display_name}</b>{isMe && <span className="you">You</span>}{r.disqualified && <span className="tag">DQ</span>}
            {usd > 0 && <span className="log-live"><span className="live-dot" aria-hidden="true" />{money(usd)} live</span>}
          </span>
          <span className="log-wl muted">{r.record}</span>
          <b className="log-bank">{money(r.bankroll)}</b>
          <span className="chev" aria-hidden="true" />
        </summary>
        <PlayerBets id={r.player_id} isMe={isMe} bets={bets} game={game} scores={scores} now={now} />
      </details>
    )
  }

  return (
    <section className="card log-players">
      {!needle && (
        <div className="seg log-sort" role="group" aria-label="Sort players">
          {([['standings', 'Standings'], ['az', 'A–Z'], ...(canLive ? [['live', 'Most live $']] : [])] as [Sort, string][]).map(([k, l]) => (
            <button key={k} className={sort === k ? 'on' : ''} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>
          ))}
        </div>
      )}
      {big && !needle && mine && row(mine, true)}
      {shown.length > 0 && <div className="log-ph muted small" aria-hidden="true"><span>#</span><span>Player</span><span>W-L</span><span>Bankroll</span><span /></div>}
      {shown.map((r) => row(r))}
      {!needle && big && !all && list.length > BIG && <button className="link log-all" onClick={() => setAll(true)}>Show all {list.length}</button>}
      {needle && list.length === 0 && <p className="muted">No player matches "{needle}".</p>}
      <p className="muted small">Tap a player to see their bets. Other players' bets show up once their game kicks off.</p>
    </section>
  )
}

/** One player's bets, grouped by game: games in progress first, then your own upcoming bets, then finished games. */
export function PlayerBets({ id, isMe, bets, game, scores, now }: {
  id: string; isMe: boolean; bets: Bet[]; game: (id: number) => Game | undefined; scores: Map<number, LiveScore>; now: number
}) {
  const by = new Map<number, Bet[]>()
  for (const b of bets) if (b.player_id === id && b.result !== 'void') by.set(b.game_id, [...(by.get(b.game_id) ?? []), b])
  const stage = (g: Game) => (g.status === 'final' ? 2 : hasStarted(g, now) ? 0 : 1)
  const groups = [...by].map(([gid, list]) => [game(gid), list] as const).filter((x): x is readonly [Game, Bet[]] => Boolean(x[0]))
    .sort(([a], [b]) => stage(a) - stage(b) || (stage(a) === 2 ? b.kickoff.localeCompare(a.kickoff) : a.kickoff.localeCompare(b.kickoff)))
  if (!groups.length) return <p className="muted small log-none">{isMe ? 'No bets yet.' : 'No bets on games that have kicked off.'}</p>
  return (
    <div className="log-pbets">
      {groups.map(([g, list]) => {
        const st = stage(g)
        return (
          <div key={g.id} className="log-pg">
            <div className="log-pg-head">
              <Matchup g={g} />
              {st === 0 && <span className="res-live"> · LIVE</span>}
              {st === 1 && <span> · {kickoffText(g.kickoff)}</span>}
              {st === 2 && g.away_score !== null && g.home_score !== null && <span> · Final {g.away_score}-{g.home_score}</span>}
            </div>
            {list.map((b) => (
              <div key={b.id} className="log-pb">
                <span>{betLabel(b, g)}</span>
                <span><b>{money(b.amount)}</b> <Outcome b={b} score={st === 0 ? scores.get(g.id) : undefined} /></span>
              </div>
            ))}
            {st === 1 && <div className="private-tag">🔒 Only you can see this until kickoff</div>}
          </div>
        )
      })}
    </div>
  )
}
