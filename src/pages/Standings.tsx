import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../supabase'
import type { PoolData } from '../data'
import type { Announcement, Bet, Game, Pick, Player, Round, Standing } from '../types'
import { betLabel, hasStarted, matchup, money, signedMoney } from '../format'
import {
  extremeFor, isLive, openKeys, ordinal, outcomeLabel, outlooks, standingsIn,
  type OutcomeKey, type PlayerOutlook, type Scenario,
} from '../whatif'
import '../whatif.css'
import { placeText, rankLabel } from '../rank'
import { summarize } from '../summary'
import { useAiSummary } from '../aiSummary'
import '../summary.css'
import { betNow, clockTime, nowChip, endedNow, leadText, linesNow, mergeBets, useLiveScores, type LiveScore } from '../liveScores'
import '../liveScores.css'
import { FilterBar, PinnedMe, Sheet, jumpToMe, pickIds, type Filter } from '../standingsUi'
import '../r4.css'
import { CasePills, casePhrase, idleFinish } from '../CasePills'
import { NextGame, type MinState } from '../nextGame'
import { Recap } from '../recap'
import { FindPlayer, Tally } from '../whoBet'
import '../r10.css'
import { ActionBoard, Wire } from '../wire'
import { Roll } from '../slot'
import { Busted, Flash, Jackpot, ScoreAlert, useFlip } from '../anim'
import { TeamLogo } from '../teams'
import '../teams.css'
import '../liveFold.css'
import { PlayerBets } from './BetLog'
import '../r8.css'
import '../rowbets.css'
import { useChet, type Chet } from '../chet'
import { BustedCard, ChetDesk, MemberCard } from '../chetUi'
import { RealName } from '../names'
import { CashAt, CashKey, CashTag, CashTags, usePayouts } from '../payouts'
import { busterOf, BusterProvider, PName, TicketKey, YouVsBuster } from '../buster'

export default function Standings({ data, me }: { data: PoolData; me: Player }) {
  const [rows, setRows] = useState<Standing[]>([])
  const [news, setNews] = useState<Announcement[]>([])
  const [liveBets, setLiveBets] = useState<Bet[]>([])
  const [myBets, setMyBets] = useState<Bet[]>([])
  // Re-check twice a minute so the page switches over by itself at kickoff.
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  const liveGames = useMemo(() => data.games.filter((g) => isLive(g, now)), [data.games, now])
  const liveIds = liveGames.map((g) => g.id).join(',')

  useEffect(() => {
    // Ties are listed by name, so their order never looks like a ranking. Busted players go by who busted last.
    supabase.rpc('get_standings').then(({ data }) => setRows(((data as Standing[]) ?? []).slice().sort((a, b) =>
      Number(a.disqualified) - Number(b.disqualified) || Number(b.bankroll) - Number(a.bankroll) || Number(a.rank ?? 0) - Number(b.rank ?? 0) || a.display_name.localeCompare(b.display_name))))
    supabase.from('announcements').select('*').order('created_at', { ascending: false }).limit(3)
      .then(({ data }) => setNews(data ?? []))
    supabase.from('bets').select('*').eq('player_id', me.id).then(({ data }) => setMyBets((data as Bet[]) ?? []))
  }, [data.version, liveIds, me.id])

  useEffect(() => {
    if (!liveIds) { setLiveBets([]); return }
    // Bets on games that have kicked off are visible to every player; the database enforces that.
    supabase.from('bets').select('*').in('game_id', liveIds.split(',').map(Number)).eq('result', 'pending')
      .then(({ data }) => setLiveBets((data as Bet[]) ?? []))
  }, [data.version, liveIds])

  const live = useLiveScores(liveIds)
  const payouts = usePayouts(data.version)
  const chet = useChet(me.id, data.version, data.players.map((p) => p.id).sort().join(','))

  // While games are live, the Next game ticket goes to the top only once the next game locks within the hour;
  // before that it waits under the leaderboard.
  const nextLock = data.games.filter((g) => g.status === 'open' && new Date(g.kickoff).getTime() > now)
    .reduce((t, g) => Math.min(t, new Date(g.kickoff).getTime()), Infinity)
  const mine = rows.find((r) => r.player_id === me.id)
  const ticket = liveGames.length > 0 && nextLock < Infinity && !mine?.disqualified
    ? <NextGame games={data.games} myBets={myBets} now={now} min={roundMin(mine, data.games, data.rounds, myBets, now)} />
    : null
  const ticketTop = ticket && nextLock - now <= 60 * 60_000

  return (
    <BusterProvider players={data.players} rows={rows}><CashTags payouts={payouts} rows={rows} players={data.players}>
      {ticketTop && ticket}
      <News items={news} />
      <Jackpot bets={myBets} playerId={me.id} />
      {liveGames.length > 0
        ? <Live rows={rows} games={liveGames} bets={liveBets} me={me} live={live} chet={chet} ticketLow={ticketTop ? null : ticket} />
        : <Quiet rows={rows} games={data.games} rounds={data.rounds} myBets={myBets} me={me} now={now} chet={chet} players={data.players} />}
    </CashTags></BusterProvider>
  )
}

// The newest announcement in one compact line. Hiding it lasts until Kevin posts a new one.
function News({ items }: { items: Announcement[] }) {
  const [hidden, setHidden] = useState(() => Number(localStorage.getItem('newsHidden') ?? 0))
  const n = items[0]
  if (!n || n.id === hidden) return null
  return (
    <section className="card news" aria-label="Announcement">
      <span className="news-tag">{new Date(n.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
      <span className="news-body">{n.body}</span>
      <button className="news-x" aria-label="Hide announcement" onClick={() => { localStorage.setItem('newsHidden', String(n.id)); setHidden(n.id) }}>×</button>
    </section>
  )
}

// ---------------------------------------------------------------------------
/** How much of the open round's minimum this player still owes, for the Next game ticket. Same rules as between games. */
function roundMin(mine: Standing | undefined, games: Game[], rounds: Round[], myBets: Bet[], now: number): MinState {
  const bank = mine ? Number(mine.bankroll) : 0
  if (!mine || mine.disqualified || bank <= 0) return null
  const next = games.filter((g) => g.status === 'open' && new Date(g.kickoff).getTime() > now)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff))[0]
  const round = next ? rounds.find((r) => r.id === next.round_id) : undefined
  if (!round) return null
  const inRound = myBets.filter((b) => b.result !== 'void' && games.find((g) => g.id === b.game_id)?.round_id === round.id)
  const need = Math.max(Number(round.min_bet) - inRound.reduce((t, b) => t + Number(b.amount), 0), 0)
  const left = bank - myBets.filter((b) => b.result === 'pending').reduce((t, b) => t + Number(b.amount), 0)
  const met = need === 0 || inRound.some((b) => b.all_in)
  return { due: met ? 0 : need, allOf: !met && left > 0 && left < need ? left : null }
}

// Games in progress: the storylines ticker, a slim score bar, then the leaderboard.

type View = 'range' | 'try' | 'now'
const VIEW_NAMES: Record<View, string> = { range: 'Best / worst', try: 'Pick winners', now: 'If it ended now' }

function Live({ rows, games, bets, me, live, chet, ticketLow }: {
  rows: Standing[]; games: Game[]; bets: Bet[]; me: Player; live: { scores: Map<number, LiveScore>; at: number | null; ok: boolean }; chet: Chet
  ticketLow: ReactNode
}) {
  // The games box starts folded to one line per game; opening it flips the full game cards down one by one.
  const [boxOpen, setBoxOpen] = useState(false)
  const [picked, setMode] = useState<View>('range')
  const hasScores = live.scores.size > 0
  // Without a score there is nothing to project, so fall back to the best / worst view.
  const mode = picked === 'now' && !hasScores ? 'range' : picked
  const [open, setOpen] = useState<string | null>(null)
  const [sc, setSc] = useState<Scenario>({})
  const [sheet, setSheet] = useState(false)
  const closeSheet = useCallback(() => setSheet(false), [])
  const [filt, setFilt] = useState<Filter>('me')
  const looks = useMemo(() => outlooks(rows, bets), [rows, bets])
  const game = (id: number) => games.find((g) => g.id === id)
  const builtIn = useMemo(() => summarize(rows, bets, games, looks), [rows, bets, games, looks])
  // Claude's version when it is available; the built-in one until then, or if it isn't.
  const { lines: written, waiting } = useAiSummary(bets.map((x) => `${x.id}:${x.amount}`).sort().join(','))
  const story = written ?? (waiting ? [] : builtIn)
  const mine = looks.get(me.id)
  const ranks = [...looks.values()].map((x) => x.nowRank)
  const tied = (r: number) => ranks.filter((x) => x === r).length > 1
  const active = rows.filter((r) => looks.has(r.player_id)).length
  // Jumping to your row from Top 10 when you're not in it switches to "Around me" first.
  const jump = () => {
    if (filt === 'top' && mine && mine.nowRank > 10) setFilt('me')
    jumpToMe()
  }

  // The view picker sits in each card's header; the Top 10 / Near me / All buttons sit under it.
  const view = (
    <div className="seg lb-seg" role="group" aria-label="Leaderboard view">
      {(['range', 'try', ...(hasScores ? ['now'] : [])] as View[]).map((v) => (
        <button key={v} className={mode === v ? 'on' : ''} aria-pressed={mode === v} onClick={() => setMode(v)}>{VIEW_NAMES[v]}</button>
      ))}
    </div>
  )
  const ctl = active > 12 ? <FilterBar total={active} f={filt} setF={setFilt} /> : null
  // With 12 or fewer players your row is always close by, so "show me" only appears in big pools.
  const jumpLine = active > 12 ? jump : undefined

  return (
    <>
      <ScoreAlert games={games} scores={live.scores} />
      <Wire story={story.map((s) => ({ head: s.head ?? 'Around the pool', text: s.text }))} waiting={waiting && !written} chet={chet.on} />
      <section className="card live-bar">
        <button className={'spread-row lf-head' + (boxOpen ? ' open' : '')} aria-expanded={boxOpen} aria-controls="lf-games" onClick={() => setBoxOpen((o) => !o)}>
          <h2>{games.length} game{games.length > 1 ? 's' : ''} in progress</h2>
          <span className="live-chip"><span className="live-dot" aria-hidden="true" />LIVE</span>
          <span className="lf-more">{boxOpen ? 'Less' : 'Details'}
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="2" fill="none" /></svg>
          </span>
        </button>
        {!boxOpen && (
          <ul className="lf-mini" id="lf-games">
            {games.map((g) => {
              const s = live.scores.get(g.id)
              const final = s?.state === 'post'
              const chips = mergeBets(bets.filter((b) => b.game_id === g.id && b.player_id === me.id)).map((b) => nowChip(s ? betNow(b, s) : null))
              const chip = chips.length === 0 ? null : chips.every((c) => c.text === chips[0].text) ? chips[0] : { cls: 'ls-chip', text: `${chips.length} bets` }
              return (
                <li key={g.id}>
                  <button className="lf-row" onClick={() => setBoxOpen(true)} aria-label={`${g.away_team} ${s?.away_score ?? ''} at ${g.home_team} ${s?.home_score ?? ''}. Show details`}>
                    <b className="lf-score">
                      <TeamLogo team={g.away_team} />
                      {s ? <><Flash text={String(s.away_score)} /><span className="lf-dash">–</span><Flash text={String(s.home_score)} /></> : <span className="lf-dash">@</span>}
                      <TeamLogo team={g.home_team} />
                    </b>
                    <span className={'lf-clock' + (final ? ' done' : '')}>{!s ? 'Kicked off' : final ? 'Final' : s.detail}</span>
                    {chip ? <span className={chip.cls}>{chip.text}</span> : <span className="lf-none">No bet</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {boxOpen && <ul className="lb-games lf-flap" id="lf-games">
          {games.map((g) => {
            const s = live.scores.get(g.id)
            const final = s?.state === 'post'
            return (
              <li key={g.id}>
                <div className="lb-line">
                  <b className="lb-score">
                    {([[g.away_team, s?.away_score], [g.home_team, s?.home_score]] as const).map(([t, sc], i) => (
                      <span key={i} className="lb-team">
                        <TeamLogo team={t} />
                        <span className="lb-tname">{t}</span>
                        <span className="lb-tscore">{s ? <Flash text={String(sc)} /> : i === 0 ? '@' : ''}</span>
                      </span>
                    ))}
                  </b>
                  <span className={'ls-clock' + (final ? ' done' : '')}>{!s ? 'Kicked off' : final ? 'Final' : s.detail}</span>
                </div>
                {s && (final
                  ? <div className="muted small">Bets settle automatically in about 10 minutes.</div>
                  : <div className="ls-lines"><span>{leadText(g, s)}</span>{linesNow(g, s).map((t) => <span key={t}>{t}</span>)}</div>)}
                {mergeBets(bets.filter((b) => b.game_id === g.id && b.player_id === me.id)).map((b) => {
                  const n = s ? betNow(b, s) : null
                  return (
                    <div key={b.id} className="lb-mine">
                      <span>You: <b>{betLabel(b, g)}</b> · {money(Number(b.amount))}</span>
                      {s && <span className={nowChip(n).cls}>{nowChip(n).text}</span>}
                    </div>
                  )
                })}
              </li>
            )
          })}
        </ul>}
        {mine && (
          <div className="lb-outlook" aria-label="Your outlook" data-you-line>
            <Cell k="now" lbl="Settled now" usd={mine.now} place={(tied(mine.nowRank) ? 'Tied for ' : '') + ordinal(mine.nowRank)} />
            {mine.bets.length > 0 ? <>
              <Cell k="win" lbl={mine.bets.length > 1 ? 'Win them all' : 'If you win'} usd={mine.best} place={casePhrase({ rows, bets, games, o: mine }, true)} />
              <Cell k="lose" lbl={mine.bets.length > 1 ? 'Lose them all' : 'If you lose'} usd={mine.worst} place={casePhrase({ rows, bets, games, o: mine }, false)} />
            </> : (
              <div className="lo-cell none muted small">
                No money riding on {games.length > 1 ? 'these games' : 'this game'}.{mine.bestRank === mine.worstRank ? ' Your place won\'t change.' : ` Others' results could move you anywhere from ${ordinal(mine.bestRank)} to ${ordinal(mine.worstRank)}.`}
              </div>
            )}
          </div>
        )}
        {boxOpen && bets.length > 0 && <ActionBoard games={games} bets={bets} me={me} onOpen={() => setSheet(true)} />}
        {hasScores && !live.ok && <p className="small ls-stamp late">Live scores are delayed{live.at ? `. Last check ${clockTime(live.at)}` : ''}.</p>}
      </section>

      {sheet && (
        <Sheet title="Who bet what" onClose={closeSheet}>
          {rows.length > 12 && <FindPlayer games={games} bets={bets} rows={rows} me={me} scores={live.scores} />}
          {games.map((g) => (
            <div key={g.id} className="sheet-game">
              <h3>{matchup(g)}</h3>
              <Tally g={g} bets={bets} rows={rows} me={me} score={live.scores.get(g.id)} />
            </div>
          ))}
          <p className="muted small">Tap a side to see everyone on it.</p>
          <button className="link sheet-more" onClick={() => { closeSheet(); location.hash = '#/log' }}>See every bet in the Bet log <span aria-hidden="true">›</span></button>
          {hasScores && live.ok && <p className="muted small">Scores checked {live.at ? clockTime(live.at) : 'just now'}, refreshed every minute.</p>}
        </Sheet>
      )}

      {mode === 'now'
        ? <EndedNow rows={rows} games={games} bets={bets} me={me} scores={live.scores} open={open} setOpen={setOpen} ctl={ctl} view={view} filt={filt} onJump={jumpLine} />
        : mode === 'range'
        ? <Ranges rows={rows} looks={looks} me={me} open={open} setOpen={setOpen} game={game} ctl={ctl} view={view} filt={filt} />
        : <TryOutcomes rows={rows} games={games} bets={bets} me={me} sc={sc} setSc={setSc} ctl={ctl} view={view} filt={filt} />}

      <p className="muted small note">
        Only bets on games that have kicked off are counted. Bets on games that haven't started stay hidden and never affect these numbers.
      </p>
      {ticketLow}

      {mine && !sheet && (
        <PinnedMe onJump={jump} enabled={active > 12}>
          <span className="pin-rank">{rankLabel(mine.nowRank, ranks)}</span>
          <b className="pin-name">{me.display_name}</b>
          <b className="pin-bank">{money(mine.now)}</b>
        </PinnedMe>
      )}
    </>
  )
}

/** One box of the live bar's "You now / If you win / If you lose" row. */
function Cell({ k, lbl, usd, place }: { k: string; lbl: string; usd: number; place: string }) {
  return <div className={'lo-cell ' + k}><span className="lo-lbl">{lbl}</span><b><Roll text={money(usd)} /></b><span className="lo-place">{place}</span></div>
}

/** A divider before a big tie ("Tied for 30th · 7 players · $200"), so a long run of T30s reads as one group. */
function tieDivider(rank: number, ranks: number[], bank: number) {
  const n = ranks.filter((x) => x === rank).length
  if (n < 3) return null
  return <div key={'tie' + rank} className="tie-div">Tied for {ordinal(rank)} · {n} players · {money(bank)}</div>
}

/** Rows to show for the filter, each with a tie divider in front of the first player of a big tie. */
function withDividers<T>(list: T[], shown: Set<string>, id: (t: T) => string, rank: (t: T) => number, bank: (t: T) => number, ranks: number[], draw: (t: T) => ReactNode) {
  const out: ReactNode[] = []
  let last: number | null = null
  for (const t of list) {
    if (!shown.has(id(t))) continue
    const r = rank(t)
    if (r !== last) { const d = tieDivider(r, ranks, bank(t)); if (d) out.push(d) }
    last = r
    out.push(draw(t))
  }
  return out
}

function YouLine({ children, onJump, label = 'You' }: { children: ReactNode; onJump?: () => void; label?: string }) {
  return onJump
    ? <button className="wi-you link-like" data-you-line onClick={onJump}>{label}: {children} <span className="muted small">· show me</span></button>
    : <p className="wi-you" data-you-line>{label}: {children}</p>
}

function Ranges({ rows, looks, me, open, setOpen, game, ctl, view, filt }: {
  rows: Standing[]; looks: Map<string, PlayerOutlook>; me: Player
  open: string | null; setOpen: (id: string | null) => void; game: (id: number) => Game | undefined
  ctl: ReactNode; view: ReactNode; filt: Filter
}) {
  const all = [...looks.values()]
  // Every live bet and its game, for the exact best / worst case wording.
  const liveBets = all.flatMap((o) => o.bets)
  const liveGames = [...new Set(liveBets.map((b) => b.game_id))].map(game).filter((g): g is Game => Boolean(g))
  const nowRanks = all.map((o) => o.nowRank)
  const lo = Math.min(...all.map((o) => o.worst), 0)
  const hi = Math.max(...all.map((o) => o.best), 1)
  const pct = (v: number) => `${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`
  const width = (a: number, b: number) => `${(((b - a) / (hi - lo)) * 100).toFixed(1)}%`
  const ranked = rows.filter((r) => looks.has(r.player_id))
  const shown = new Set(pickIds(ranked.map((r) => r.player_id), me.id, filt))
  const dq = rows.filter((r) => !looks.has(r.player_id))
  const flip = useFlip<HTMLElement>()

  return (
    <section className="card lb-card" ref={flip}>
      <div className="spread-row lb-headrow">
        <h2>Leaderboard</h2>
        {view}
      </div>
      {ctl}
      <div className="wi-legend muted small" aria-hidden="true">
        <span><i className="k-lose" />could lose</span>
        <span><i className="k-win" />could win</span>
      </div>
      <p className="muted small wi-hint">Tap a player to see their live bets.</p>
      <TicketKey rows={ranked} />
      {withDividers(ranked, shown, (r) => r.player_id, (r) => looks.get(r.player_id)!.nowRank, (r) => looks.get(r.player_id)!.now, nowRanks, (r) => {
        const o = looks.get(r.player_id)!
        const isOpen = open === r.player_id
        const isMe = r.player_id === me.id
        return (
          <button key={r.player_id} className={'wi-row compact' + (isMe ? ' me' : '')} aria-expanded={isOpen} data-me-row={isMe || undefined} data-flip={`${r.player_id}|${o.nowRank}`}
            onClick={() => setOpen(isOpen ? null : r.player_id)}>
            <div className="wi-top">
              <span className="wi-rank">{rankLabel(o.nowRank, nowRanks)}</span>
              <b className="wi-name"><span className="wi-nm"><PName id={r.player_id} name={r.display_name} /><CashTag id={r.player_id} /></span>{o.now <= 0 && <Busted />}</b>
              {o.bets.length > 0 ? (
                <div className="wi-bar" aria-label={`Could end between ${money(o.worst)} and ${money(o.best)}`}>
                  <div className="wi-track" />
                  <div className="wi-lose" style={{ left: pct(o.worst), width: width(o.worst, o.now) }} />
                  <div className="wi-win" style={{ left: pct(o.now), width: width(o.now, o.best) }} />
                  <div className="wi-now" style={{ left: pct(o.now) }} />
                </div>
              ) : <span className="wi-nobar muted small">no live bets</span>}
              <span className="wi-bank">
                <b>{money(o.now)}</b>
                {o.bets.length > 0 && <span className="wi-rng">{money(o.worst)}–{money(o.best)}</span>}
              </span>
              <span className={'chev' + (isOpen ? ' up' : '')} aria-hidden="true" />
            </div>
            {isOpen && (o.bets.length === 0
              ? <div className="wi-box"><RealName id={r.player_id} />{r.display_name} has no bets on live games{idleFinish({ rows, bets: liveBets, games: liveGames, o })}.</div>
              : (
                <div className="wi-box live">
                  <RealName id={r.player_id} />
                  <div className="wi-tbl wi-tbl-head"><span>Live bet</span><span>Riding</span><span>Wins</span><span>Loses</span></div>
                  {mergeBets(o.bets).map((b) => {
                    const g = game(b.game_id)
                    const amt = Number(b.amount)
                    return (
                      <div key={b.id} className="wi-tbl">
                        <span><b>{betLabel(b, g)}</b>{g && <span className="muted small wi-tbl-game">{matchup(g)}</span>}</span>
                        <span>{money(amt)}</span>
                        <span className="up">{signedMoney(amt)}</span>
                        <span className="down">{signedMoney(-amt)}</span>
                      </div>
                    )
                  })}
                  <CasePills rows={rows} bets={liveBets} games={liveGames} o={o} />
                </div>
              ))}
          </button>
        )
      })}
      {filt === 'all' && dq.map((r) => (
        <div key={r.player_id} className="wi-row dq">
          <div className="wi-top"><span className="wi-rank">—</span><b className="wi-name">{r.display_name}<span className="tag">DQ</span></b><b className="wi-bank">{money(r.bankroll)}</b></div>
        </div>
      ))}
      <ShowingNote filt={filt} n={shown.size} total={ranked.length} />
      <CashKey />
    </section>
  )
}

function ShowingNote({ filt, n, total }: { filt: Filter; n: number; total: number }) {
  if (filt === 'all' || n >= total) return null
  return <p className="muted small lb-showing">Showing {n} of {total} players. Pick "All {total}" above to see everyone.</p>
}

/** The standings if every game with a live score ended exactly as it stands. Tap a player for their live bets. */
function EndedNow({ rows, games, bets, me, scores, open, setOpen, ctl, view, filt, onJump }: {
  rows: Standing[]; games: Game[]; bets: Bet[]; me: Player; scores: Map<number, LiveScore>
  open: string | null; setOpen: (id: string | null) => void; ctl: ReactNode; view: ReactNode; filt: Filter; onJump?: () => void
}) {
  const then = useMemo(() => endedNow(rows, bets, scores), [rows, bets, scores])
  const ranks = [...then.values()].map((v) => v.rank)
  const sorted = rows.filter((r) => then.has(r.player_id))
    .sort((a, b) => then.get(b.player_id)!.bank - then.get(a.player_id)!.bank || then.get(a.player_id)!.rank - then.get(b.player_id)!.rank || a.display_name.localeCompare(b.display_name))
  const shown = new Set(pickIds(sorted.map((r) => r.player_id), me.id, filt))
  const noScore = games.filter((g) => !scores.has(g.id))
  const mine = then.get(me.id)
  const flip = useFlip<HTMLElement>()
  return (
    <CashAt spots={sorted.map((r) => ({ id: r.player_id, rank: then.get(r.player_id)!.rank }))}>
    <section className="card lb-card" ref={flip}>
      <div className="spread-row lb-headrow"><h2>Leaderboard</h2>{view}</div>
      {ctl}
      {mine && (
        <YouLine label="If it ended now, you'd be" onJump={onJump}><b>{placeText(mine.rank, ranks.filter((x) => x === mine.rank).length > 1)}</b> with <b>{money(mine.bank)}</b>
          {mine.delta !== 0 && <span className={mine.delta > 0 ? 'up' : 'down'}> ({signedMoney(mine.delta)})</span>}</YouLine>
      )}
      <p className="muted small wi-hint">Tap a player to see how their live bets stand.</p>
      <TicketKey rows={sorted} />
      {withDividers(sorted, shown, (r) => r.player_id, (r) => then.get(r.player_id)!.rank, (r) => then.get(r.player_id)!.bank, ranks, (r) => {
        const v = then.get(r.player_id)!
        const m = v.wasRank - v.rank
        const isMe = r.player_id === me.id
        const isOpen = open === r.player_id
        const theirs = mergeBets(bets.filter((b) => b.player_id === r.player_id))
        return (
          <button key={r.player_id} className={'ls-row' + (isMe ? ' me' : '')} aria-expanded={isOpen} data-me-row={isMe || undefined} data-flip={`${r.player_id}|${v.rank}`} onClick={() => setOpen(isOpen ? null : r.player_id)}>
            <div className="wi-proj">
              <span className="wi-rank">{rankLabel(v.rank, ranks)}</span>
              <span className={'wi-move ' + (m > 0 ? 'up' : 'down')} title={m === 0 ? undefined : `${m > 0 ? 'Up' : 'Down'} ${Math.abs(m)} place${Math.abs(m) > 1 ? 's' : ''}`}>{m === 0 ? '' : m > 0 ? `▲ ${m}` : `▼ ${-m}`}</span>
              <b className="wi-name"><span className="wi-nm"><PName id={r.player_id} name={r.display_name} /><CashTag id={r.player_id} /></span>{v.bank <= 0 && <Busted />}</b>
              <span className={'wi-delta ' + (v.delta > 0 ? 'up' : 'down')}>{v.delta === 0 ? '' : signedMoney(v.delta)}</span>
              <b className="wi-bank">{money(v.bank)}</b>
              <span className={'chev' + (isOpen ? ' up' : '')} aria-hidden="true" />
            </div>
            {isOpen && (
              <div className="ls-bets">
                <RealName id={r.player_id} />
                {theirs.length === 0 && <span className="muted">No bets on the games in progress.</span>}
                {theirs.map((b) => {
                  const g = games.find((x) => x.id === b.game_id)
                  const s = scores.get(b.game_id)
                  const n = s ? betNow(b, s) : null
                  return (
                    <div key={b.id}>
                      <span>{betLabel(b, g)} · {money(Number(b.amount))}</span>
                      <span className={nowChip(n).cls}>{s ? nowChip(n).text : 'No score yet'}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </button>
        )
      })}
      <ShowingNote filt={filt} n={shown.size} total={sorted.length} />
      <p className="muted small">
        Where everyone would land if {scores.size > 1 ? 'these games' : 'the game'} ended with the score right now. ▲ and ▼ show places gained or lost.
        {noScore.length > 0 && ` No live score yet for ${noScore.map(matchup).join(' or ')}, so those bets are left out.`}
        {' '}Nothing is final until the final score is confirmed.
      </p>
      <CashKey />
    </section>
    </CashAt>
  )
}

/** The results that give this player their best (or worst) possible finish: their own bets win (or lose),
    and every other live line goes whichever way helps (or hurts) their place most. */
function finishFor(playerId: string, rows: Standing[], bets: Bet[], keys: OutcomeKey[], best: boolean): Scenario {
  const base = extremeFor(playerId, bets, best)
  const rest = keys.filter((k) => !base[k])
  if (rest.length > 10) return base
  const sides = (k: OutcomeKey): Pick[] => (k.endsWith(':total') ? ['over', 'under'] : ['away', 'home'])
  let pick = base, score = best ? Infinity : -Infinity
  for (let mask = 0; mask < 1 << rest.length; mask++) {
    const sc: Scenario = { ...base }
    rest.forEach((k, i) => { sc[k] = sides(k)[(mask >> i) & 1] })
    const all = standingsIn(rows, bets, sc)
    const me = all.get(playerId)
    if (!me) return base
    // Ties share the place; among equal places, best prefers fewer players tied with you.
    const tiedWith = [...all.values()].filter((v) => v.rank === me.rank).length
    const v = me.rank * 100 + (best ? tiedWith : -tiedWith)
    if (best ? v < score : v > score) { score = v; pick = sc }
  }
  return pick
}

function TryOutcomes({ rows, games, bets, me, sc, setSc, ctl, view, filt }: {
  rows: Standing[]; games: Game[]; bets: Bet[]; me: Player; sc: Scenario; setSc: (s: Scenario) => void; ctl: ReactNode; view: ReactNode; filt: Filter
}) {
  const keys = openKeys(bets)
  const nowS = standingsIn(rows, bets, {})
  const thenS = standingsIn(rows, bets, sc)
  const picked = keys.filter((k) => sc[k]).length
  const thenRanks = [...thenS.values()].map((v) => v.rank)
  const iHaveBets = bets.some((b) => b.player_id === me.id)
  // Which quick case is showing, so its button stays lit until a pick changes it.
  const [pressed, setPressed] = useState<'best' | 'worst' | 'reset' | null>(null)
  const toggle = (k: OutcomeKey, p: Pick) => {
    const n = { ...sc }
    if (n[k] === p) delete n[k]
    else n[k] = p
    setSc(n)
    setPressed(null)
  }
  const sorted = rows.filter((r) => thenS.has(r.player_id))
    .sort((a, b) => thenS.get(b.player_id)!.bank - thenS.get(a.player_id)!.bank || thenS.get(a.player_id)!.rank - thenS.get(b.player_id)!.rank || a.display_name.localeCompare(b.display_name))

  const shown = new Set(pickIds(sorted.map((r) => r.player_id), me.id, filt))
  const flip = useFlip<HTMLElement>()
  return (
    <>
      <section className="card wi-try">
        <div className="spread-row lb-headrow"><h2>Leaderboard</h2>{view}</div>
        {keys.length === 0 ? <p className="muted">Nobody has a bet on the games in progress, so nothing can change.</p> : <>
          <p className="muted small wi-hint">Pick a winner for each line, or start from a case:</p>
          <div className="row wi-quick">
            {iHaveBets && <button className="wi-best" aria-pressed={pressed === 'best'} onClick={() => { setSc(finishFor(me.id, rows, bets, keys, true)); setPressed('best') }}>My best case</button>}
            {iHaveBets && <button className="wi-worst" aria-pressed={pressed === 'worst'} onClick={() => { setSc(finishFor(me.id, rows, bets, keys, false)); setPressed('worst') }}>My worst case</button>}
            <button onClick={() => { setSc({}); setPressed(null) }}>Reset</button>
          </div>
          {games.map((g) => {
            const mine = keys.filter((k) => k.startsWith(g.id + ':'))
            if (!mine.length) return null
            return (
              <div key={g.id} className="wi-try-game">
                <b>{matchup(g)}</b>
                <div className="picks wi-picks">
                  {mine.flatMap((k) => (k.endsWith(':total') ? (['over', 'under'] as Pick[]) : (['away', 'home'] as Pick[])).map((p) => (
                    <button key={k + p} className={sc[k] === p ? 'pick on' : 'pick'} aria-pressed={sc[k] === p} onClick={() => toggle(k, p)}>
                      {outcomeLabel(g, k, p, true)}
                    </button>
                  )))}
                </div>
              </div>
            )
          })}
        </>}
      </section>
      <CashAt spots={sorted.map((r) => ({ id: r.player_id, rank: thenS.get(r.player_id)!.rank }))}>
      <section className="card lb-card" ref={flip}>
        <div className="spread-row">
          <h2>Standings if that happens</h2>
          <span className="muted small">{picked ? `${picked} of ${keys.length} lines picked` : 'nothing picked yet'}</span>
        </div>
        {ctl}
        {(() => {
          const a = nowS.get(me.id), b = thenS.get(me.id)
          if (!a || !b) return null
          const d = b.bank - a.bank
          return <p className="wi-you" data-you-line>You: <b>{placeText(b.rank, thenRanks.filter((x) => x === b.rank).length > 1)}</b> with <b>{money(b.bank)}</b>{d !== 0 && <span className={d > 0 ? 'up' : 'down'}> ({signedMoney(d)})</span>}</p>
        })()}
        {picked > 0 && picked < keys.length && (
          <p className="muted small wi-partial">{keys.length - picked} line{keys.length - picked > 1 ? 's are still unpicked and count' : ' is still unpicked and counts'} as pending, so these places aren't final.</p>
        )}
        {withDividers(sorted, shown, (r) => r.player_id, (r) => thenS.get(r.player_id)!.rank, (r) => thenS.get(r.player_id)!.bank, thenRanks, (r) => {
          const a = nowS.get(r.player_id)!, b = thenS.get(r.player_id)!
          const d = b.bank - a.bank, m = a.rank - b.rank
          const partial = picked > 0 && picked < keys.length
          return (
            <div key={r.player_id} className={'wi-proj' + (r.player_id === me.id ? ' me' : '')} data-me-row={r.player_id === me.id || undefined} data-flip={`${r.player_id}|${b.rank}`}>
              <span className="wi-rank">{rankLabel(b.rank, thenRanks)}</span>
              <span className={'wi-move ' + (partial ? 'partial' : m > 0 ? 'up' : 'down')} title={m === 0 ? undefined : `${m > 0 ? 'Up' : 'Down'} ${Math.abs(m)} place${Math.abs(m) > 1 ? 's' : ''}`}>{m === 0 ? '' : m > 0 ? `▲ ${m}` : `▼ ${-m}`}</span>
              <b className="wi-name"><span className="wi-nm"><PName id={r.player_id} name={r.display_name} /><CashTag id={r.player_id} /></span>{b.bank <= 0 && <Busted />}</b>
              <span className={'wi-delta ' + (d > 0 ? 'up' : 'down')}>{d === 0 ? '' : signedMoney(d)}</span>
              <b className="wi-bank">{money(b.bank)}</b>
            </div>
          )
        })}
          <ShowingNote filt={filt} n={shown.size} total={sorted.length} />
        <p className="muted small">Tap an outcome for each live game to see where everyone would land. ▲ and ▼ show places gained or lost; the dollar amount is the bankroll change.</p>
        <CashKey />
      </section>
      </CashAt>
    </>
  )
}

// ---------------------------------------------------------------------------
// Between games: settled bankrolls only, the round minimum reminder and what it takes to pass each player.

function Quiet({ rows, games, rounds, myBets, me, now, chet, players }: {
  rows: Standing[]; games: Game[]; rounds: Round[]; myBets: Bet[]; me: Player; now: number; chet: Chet; players: Player[]
}) {
  const mine = rows.find((r) => r.player_id === me.id)
  const myBank = mine ? Number(mine.bankroll) : 0
  // Same Top 10 / Near me / All filter and pinned "Jump to me" row as during games.
  const [filt, setFilt] = useState<Filter>('me')
  const ranked = rows.filter((r) => !r.disqualified)
  const active = ranked.length
  const shown = new Set(pickIds(ranked.map((r) => r.player_id), me.id, filt))
  const showFilter = active > 12
  const myRank = mine?.rank == null ? null : Number(mine.rank)
  const jump = () => {
    if (filt === 'top' && myRank !== null && myRank > 10) setFilt('me')
    else if (filt !== 'all' && !shown.has(me.id)) setFilt('me')
    jumpToMe()
  }
  const next = games.filter((g) => g.status === 'open' && new Date(g.kickoff).getTime() > now)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff))[0]
  const canTry = mine && !mine.disqualified && myBank > 0
  const ranks = rows.map((r) => (r.rank == null ? null : Number(r.rank)))
  // "A $21 win puts you ahead" only for the nearest player above you and the nearest below, not under every row.
  const hintFor = new Set<string>()
  {
    const above = ranked.filter((r) => Number(r.bankroll) > myBank), below = ranked.filter((r) => Number(r.bankroll) < myBank)
    if (above.length) hintFor.add(above[above.length - 1].player_id)
    if (below.length) hintFor.add(below[0].player_id)
  }
  // The round that's open for betting now, and how much of its minimum this player has covered.
  const round = next ? rounds.find((r) => r.id === next.round_id) : undefined
  const roundBet = round
    ? myBets.filter((b) => b.result !== 'void' && games.find((g) => g.id === b.game_id)?.round_id === round.id)
      .reduce((t, b) => t + Number(b.amount), 0)
    : 0
  const left = myBank - myBets.filter((b) => b.result === 'pending').reduce((t, b) => t + Number(b.amount), 0)
  const need = round ? Math.max(Number(round.min_bet) - roundBet, 0) : 0
  const wentAllIn = myBets.some((b) => b.all_in && b.result !== 'void' && games.find((g) => g.id === b.game_id)?.round_id === round?.id)

  // Bets on finished games that haven't settled yet: the score is in but bankrolls are about to move.
  const settling = myBets.some((b) => b.result === 'pending' && games.find((g) => g.id === b.game_id)?.status === 'final')
  const minMet = need === 0 || wentAllIn
  // For the Next game ticket: how much of the round minimum is still due, and whether it has to be all they have left.
  const min: MinState = canTry && round
    ? { due: minMet ? 0 : need, allOf: !minMet && left > 0 && left < need ? left : null }
    : null

  const flip = useFlip<HTMLElement>()
  // Between games, tapping a player opens their bet log. Other players' bets on games that haven't kicked off stay hidden
  // (commissioners can read them, so they're filtered here too).
  const [openId, setOpenId] = useState<string | null>(null)
  const [allBets, setAllBets] = useState<Bet[] | null>(null)
  useEffect(() => {
    if (!openId || allBets) return
    supabase.from('bets').select('*').order('created_at').then(({ data }) => setAllBets((data as Bet[]) ?? []))
  }, [openId, allBets])
  useEffect(() => { setAllBets(null) }, [myBets])
  const gameOf = (id: number) => games.find((g) => g.id === id)
  const seen = (allBets ?? []).filter((b) => {
    const g = gameOf(b.game_id)
    return b.player_id === me.id || (g !== undefined && hasStarted(g, now))
  })
  const noScores = useMemo(() => new Map<number, LiveScore>(), [])
  const toggle = (id: string) => setOpenId((o) => (o === id ? null : id))
  return (
    <>
      <MemberCard chet={chet} me={me} players={players} />
      {mine && !mine.disqualified && myBank <= 0 && myBets.some((b) => b.result !== 'pending') && <BustedCard chet={chet} me={me} />}
      {!settling && !mine?.disqualified && <NextGame games={games} myBets={myBets} now={now} min={min} />}
      <Recap games={games} rows={rows} myBets={myBets} now={now} chet={chet}
        fallback={<ChetDesk chet={chet} games={games} rows={rows} players={players} me={me} now={now} due={min?.due ?? 0} />} />
      {settling && canTry && round && (
        <section className={'card wi-min' + (need > 0 && !wentAllIn ? ' due' : '')}>
          <h2>{round.name}</h2>
          {need === 0 || wentAllIn ? (
            <p>You've bet {money(roundBet)} this round, so the {money(round.min_bet)} minimum is met.</p>
          ) : left > 0 && left < need ? (
            <p>You have {money(left)} left, which is under the {money(round.min_bet)} minimum, so your bet this round has to be all of it.</p>
          ) : (
            <p>
              Your bets this round need to add up to at least <b>{money(round.min_bet)}</b>, or{' '}
              {round.disqualify_on_miss ? <b>you're disqualified</b> : <>you lose <b>{money(round.missed_penalty)}</b></>}.
              {' '}You've bet {money(roundBet)} so far{roundBet > 0 ? `, so ${money(need)} to go` : ''}.
            </p>
          )}
        </section>
      )}
      <section className="card lb-card" ref={flip}>
        <div className="spread-row">
          <h2>Leaderboard</h2>
        </div>
        {showFilter && <FilterBar total={active} f={filt} setF={setFilt} />}
        {active > 12 && mine && !mine.disqualified && myRank !== null && (
          <YouLine onJump={jump}><b>{placeText(myRank, ranks.filter((x) => x === myRank).length > 1)}</b> with <b>{money(myBank)}</b></YouLine>
        )}
        <YouVsBuster me={me.id} rows={rows} />
        <TicketKey rows={ranked} />
        <table className="board">
          <thead>
            <tr><th>#</th><th>Player</th><th className="num">W-L</th><th className="num">Bankroll</th></tr>
          </thead>
          <tbody>
            {rows.filter((r) => (r.disqualified ? filt === 'all' || active <= 12 : shown.has(r.player_id))).map((r) => {
              const d = Number(r.bankroll) - myBank
              const isMe = r.player_id === me.id
              const isOpen = openId === r.player_id
              return (
                <Fragment key={r.player_id}>
                <tr className={(isMe ? 'me ' : '') + (r.disqualified ? 'dq ' : '') + 'rb-row' + (isOpen ? ' open' : '')} data-me-row={isMe || undefined} data-flip={`${r.player_id}|${r.rank ?? 999}`}
                  tabIndex={0} role="button" aria-expanded={isOpen} aria-label={`${r.display_name}: show bets`}
                  onClick={() => toggle(r.player_id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(r.player_id) } }}>
                  <td>{r.rank == null ? '—' : rankLabel(Number(r.rank), ranks)}</td>
                  <td>
                    <PName id={r.player_id} name={r.display_name} /><CashTag id={r.player_id} />{r.disqualified ? <span className="tag">DQ</span> : Number(r.bankroll) <= 0 && <Busted />}
                    {canTry && hintFor.has(r.player_id) && (
                      <div className="muted small">
                        {d > 0 ? `A ${money(d + 1)} win puts you ahead` : d < 0 ? `A ${money(-d + 1)} loss drops you behind` : 'Tied with you'}
                      </div>
                    )}
                  </td>
                  <td className="num">{r.record}</td>
                  <td className="num strong">{money(r.bankroll)}<span className="chev" aria-hidden="true" /></td>
                </tr>
                {isOpen && (
                  <tr className="rb-bets"><td colSpan={4}>
                    <RealName id={r.player_id} />
                    {allBets ? <PlayerBets id={r.player_id} isMe={isMe} bets={seen} game={gameOf} scores={noScores} now={now} /> : <p className="muted small log-none">Loading bets…</p>}
                  </td></tr>
                )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        <ShowingNote filt={filt} n={shown.size} total={active} />
        <CashKey />
        <p className={'muted small' + (active > 12 ? ' note' : '')}>Bankroll counts finished games only. Bets on games that haven't started stay hidden. Best and worst case scenarios show up here once a game kicks off. Tap a player to see their bets.{busterOf(players) && " Tap Buster's name to see how to beat him."}</p>
      </section>
      {mine && !mine.disqualified && myRank !== null && (
        <PinnedMe onJump={jump} enabled={active > 12}>
          <span className="pin-rank">{rankLabel(myRank, ranks)}</span>
          <b className="pin-name">{me.display_name}</b>
          <b className="pin-bank">{money(myBank)}</b>
        </PinnedMe>
      )}
    </>
  )
}
