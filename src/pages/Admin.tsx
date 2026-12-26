import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { errText, supabase } from '../supabase'
import { ask } from '../confirm'
import type { PoolData } from '../data'
import { fetchLiveScores, type LiveScore } from '../liveScores'
import '../liveScores.css'
import '../penalties.css'
import { SpreadInput, num } from '../SpreadInput'
import { KickoffPicker } from '../kickoff'
import type { Adjustment, Bet, BetType, Game, GameStatus, Pick, Player } from '../types'
import { betLabel, betStatus, effectiveStatus, hasStarted, kickoffText, line, matchup, money, signedMoney } from '../format'
import { PayoutsAdmin } from '../payouts'
import { AiCosts } from '../aiCost'
import { fullName, MONIKER_MAX, NameEditor, useRealNames, type PlayerName } from '../names'

type Heat = 'mild' | 'salty' | 'savage' | 'nofilter'
/** A player's Chet cap ('' = the pool's heat dial). */
const chetCap = (p: Player) => (p as Player & { chet_heat?: string | null }).chet_heat ?? ''

/** A commissioner can be blocked from seeing bets on games that haven't kicked off. The database enforces it. */
type Blockable = Player & { bets_blocked?: boolean; bets_blocked_by?: string | null }

type Section = 'games' | 'enter' | 'bets' | 'players' | 'rounds' | 'news' | 'payouts'

const SECTIONS: Section[] = ['games', 'news', 'enter', 'bets', 'players', 'payouts', 'rounds']

/** The admin area. Which section is showing lives in the page address, so Back returns to the last section. */
export default function Admin({ data: pool, sub, onSection, chatAdmin }: { data: PoolData; sub?: string; onSection: (s: Section) => void; chatAdmin?: ReactNode }) {
  // Commissioners see real names next to monikers everywhere in Admin.
  const { names, named: data } = useRealNames(pool)
  // 'ai' was its own tab for a few minutes; old links land on the section it moved to.
  const section: Section = sub === 'ai' ? 'news' : SECTIONS.includes(sub as Section) ? (sub as Section) : 'games'
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [meId, setMeId] = useState('')
  useEffect(() => { supabase.auth.getSession().then(({ data }) => setMeId(data.session?.user.id ?? '')) }, [])
  const blocked = Boolean((data.players.find((p) => p.id === meId) as Blockable | undefined)?.bets_blocked)

  /** Run an admin action, show the result, refresh everything. */
  async function act(fn: () => PromiseLike<{ error: unknown }>, okText?: string) {
    setMsg(null)
    const { error } = await fn()
    if (error) setMsg({ ok: false, text: errText(error) })
    else if (okText) setMsg({ ok: true, text: okText })
    await data.reload()
    return !error
  }

  const sections: [Section, string][] = [
    ['games', 'Games & lines'],
    ['news', 'Chet & Chat'],
    ['enter', 'Enter a bet'],
    ['bets', 'All bets'],
    ['players', 'Players'],
    ['payouts', 'Payouts'],
    ['rounds', 'Rounds & penalties'],
  ]
  const props = { data, act, setMsg, meId, blocked }
  return (
    <>
      <div className="seg scroll" role="tablist" aria-label="Admin sections">
        {sections.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={section === k} className={section === k ? 'on' : ''} onClick={(e) => { onSection(k); setMsg(null); e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }) }}>{l}</button>
        ))}
      </div>
      {msg && <div className={'card ' + (msg.ok ? 'success' : 'error')}>{msg.text}</div>}
      {blocked && <p className="muted small note">Another commissioner has blocked your view of other players' bets until each game kicks off. Any other commissioner can lift it, on the Players page. You can still block or unblock the others there.</p>}
      {section === 'games' && <Games {...props} />}
      {section === 'enter' && <EnterBet {...props} />}
      {section === 'bets' && <AllBets {...props} />}
      {section === 'players' && <Players {...props} players={pool.players} names={names} />}
      {section === 'payouts' && <PayoutsAdmin data={pool} act={act} />}
      {section === 'rounds' && <Rounds {...props} />}
      {section === 'news' && <>
        <News {...props} />
        <ChetAdmin data={data} act={act} />
        {chatAdmin}
        <AiCosts />
      </>}
    </>
  )
}

type Act = (fn: () => PromiseLike<{ error: unknown }>, okText?: string) => Promise<boolean>
type Props = { data: PoolData; act: Act; setMsg: (m: { ok: boolean; text: string } | null) => void; meId: string; blocked: boolean }

/** "packers" -> "Packers", "ohio st" -> "Ohio St". Leaves "LA Rams" alone. */
const teamName = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/(^|\s)(\S)/g, (_m, sp, c) => sp + c.toUpperCase())
const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

/** Short date for lists: "Dec 14, 4:08 PM". */
const shortWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// ---------------------------------------------------------------------------

function Games({ data, act, blocked }: Props) {
  const [roundId, setRoundId] = useState<number | ''>('')
  const [away, setAway] = useState('')
  const [home, setHome] = useState('')
  const [kickoff, setKickoff] = useState('')
  const [spread, setSpread] = useState('')
  const [total, setTotal] = useState('')
  const rid = roundId || data.rounds[0]?.id

  async function add(e: React.FormEvent) {
    e.preventDefault()
    const ok = await act(
      () => supabase.from('games').insert({
        round_id: rid, away_team: teamName(away), home_team: teamName(home),
        kickoff: new Date(kickoff).toISOString(), spread: num(spread), total: num(total), status: 'draft',
      }),
      `Added ${away} @ ${home} as a draft. Players won't see it until you release lines.`,
    )
    if (ok) { setAway(''); setHome(''); setSpread(''); setTotal('') }
  }

  return (
    <>
      <details className="card add-game">
        <summary><span className="add-plus" aria-hidden="true">+</span> Add a game</summary>
        <form className="grid-form" onSubmit={add}>
          <label>Round
            <select value={rid ?? ''} onChange={(e) => setRoundId(Number(e.target.value))}>
              {data.rounds.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label>Away team<input required value={away} onChange={(e) => setAway(e.target.value)} placeholder="Packers" /></label>
          <label>Home team<input required value={home} onChange={(e) => setHome(e.target.value)} placeholder="Eagles" /></label>
          <KickoffPicker value={kickoff} onChange={setKickoff} />
          <p className="muted small">Close is fine. Once the game is added, the app corrects the time from the NFL schedule.</p>
          <SpreadInput away={away} home={home} value={spread} onChange={setSpread} />
          <label>Over/under<input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="45.5" /></label>
          <button className="primary" disabled={!kickoff}>Add game</button>
        </form>
      </details>

      {data.rounds.map((r) => {
        const games = data.games.filter((g) => g.round_id === r.id)
        if (!games.length) return null
        const drafts = games.filter((g) => g.status === 'draft')
        return (
          <section key={r.id} className="card">
            <div className="spread-row">
              <h2>{r.name}</h2>
              {drafts.length > 0 && (
                <button className="primary" onClick={() => act(
                  () => supabase.from('games').update({ status: 'open' }).in('id', drafts.map((g) => g.id)),
                  `Released ${drafts.length} game(s). Players can bet on them now.`,
                )}>Release {drafts.length} line{drafts.length > 1 ? 's' : ''}</button>
              )}
            </div>
            {games.map((g) => <GameRow key={g.id} g={g} act={act} blocked={blocked} rounds={data.rounds} />)}
          </section>
        )
      })}
      <p className="muted small note">Tip: add the College Football Championship to the round that shares its weekend.</p>
    </>
  )
}

function GameRow({ g, act, blocked, rounds }: { g: Game; act: Act; blocked: boolean; rounds: PoolData['rounds'] }) {
  const [editing, setEditing] = useState(false)
  const [roundId, setRoundId] = useState(g.round_id)
  const [spread, setSpread] = useState(String(g.spread ?? ''))
  const [total, setTotal] = useState(String(g.total ?? ''))
  const [kickoff, setKickoff] = useState(toLocalInput(g.kickoff))
  // The schedule feed can move a kickoff while this page is open. Show the new time, so an old one can't be saved over it.
  useEffect(() => setKickoff(toLocalInput(g.kickoff)), [g.kickoff])
  const [away, setAway] = useState(String(g.away_score ?? ''))
  const [home, setHome] = useState(String(g.home_score ?? ''))
  const [scoring, setScoring] = useState(false)
  // The score feed's number, offered when the score boxes open. Kevin still decides what is saved.
  const [feed, setFeed] = useState<LiveScore | null>(null)
  useEffect(() => {
    if (!scoring || g.status === 'final') return
    let stop = false
    fetchLiveScores().then((r) => {
      const s = r?.scores?.find((x) => Number(x.game_id) === g.id)
      if (stop || !s) return
      setFeed(s)
      // Only a finished game is filled in for him, and never over something he typed.
      if (s.state === 'post') { setAway((v) => v || String(s.away_score)); setHome((v) => v || String(s.home_score)) }
    })
    return () => { stop = true }
  }, [scoring, g.id, g.status])
  const status = effectiveStatus(g)
  // What the tag says: LIVE once the game has kicked off, LOCKED only when betting was closed early.
  const tag = status === 'locked' && Date.now() >= new Date(g.kickoff).getTime() ? 'live' : status
  // A game takes about 3 hours, so until then score entry is offered quietly rather than as the main action.
  const likelyOver = Date.now() >= new Date(g.kickoff).getTime() + 3 * 3600_000

  const setStatus = (s: GameStatus, okText?: string) => act(() => supabase.from('games').update({ status: s }).eq('id', g.id), okText)
  const saveScore = async () => {
    if (!(await ask({
      title: `Save ${g.away_team} ${away}, ${g.home_team} ${home} as the final score?`,
      body: 'This settles every bet on this game, and players see the results right away.',
      confirmLabel: 'Save final score',
      cancelLabel: 'Not yet',
    }))) return
    const ok = await act(
      () => supabase.rpc('finalize_game', { p_game: g.id, p_away: Number(away), p_home: Number(home) }),
      `Final score saved and bets settled for ${matchup(g)}.`,
    )
    if (ok) setScoring(false)
  }

  const linesChanged = num(spread) !== (g.spread === null ? null : Number(g.spread)) || num(total) !== (g.total === null ? null : Number(g.total))
  const kickoffChanged = Boolean(kickoff) && kickoff !== toLocalInput(g.kickoff)
  const linesText = (sp: number | null, tot: number | null) =>
    `${sp === null ? 'no spread' : sp === 0 ? "pick'em" : `${sp < 0 ? g.home_team : g.away_team} by ${Math.abs(sp)}`}, O/U ${tot ?? 'none'}`

  const saveLines = async () => {
    const sp = num(spread), tot = num(total)
    const update = () => supabase.from('games').update({ spread: sp, total: tot }).eq('id', g.id)
    if (g.status === 'draft') return act(update, 'Lines saved.')
    const change = `${linesText(g.spread === null ? null : Number(g.spread), g.total === null ? null : Number(g.total))} → ${linesText(sp, tot)}.`
    if (hasStarted(g)) {
      if (await ask({
        title: `Update lines for ${matchup(g)}?`,
        body: `${change} Betting is closed, so bets already placed keep the line they were made at.${Date.now() < new Date(g.kickoff).getTime() ? ' If you open betting again, bets at the old line are cancelled.' : ''}`,
        confirmLabel: 'Update lines',
        cancelLabel: 'Cancel',
      })) await act(update, 'Lines updated. Bets already placed keep their line.')
      return
    }
    // Moving a posted line cancels the bets on it. The database does that, the announcement and the alerts (0003_line_moves.sql).
    const spreadMoved = g.spread !== null && sp !== Number(g.spread)
    const totalMoved = g.total !== null && tot !== Number(g.total)
    if (!spreadMoved && !totalMoved) return act(update, 'Lines saved.')
    const { data: placed, error } = await supabase.from('bets').select('id,bet_type').eq('game_id', g.id).eq('result', 'pending')
    const n = ((placed ?? []) as { id: number; bet_type: BetType }[]).filter((b) => (b.bet_type === 'spread' ? spreadMoved : totalMoved)).length
    const what = spreadMoved && totalMoved ? 'the spread or the over/under' : spreadMoved ? 'the spread' : 'the over/under'
    // A blocked commissioner can't see other players' bets, so the count would be wrong.
    const known = !blocked && !error
    if (!await ask({
      title: `Move the line for ${matchup(g)}?`,
      body: `${change} ${!known ? `Any bets already placed on ${what} will be cancelled and the money returned.`
        : n ? `${n} bet${n > 1 ? 's' : ''} already placed on ${what} will be cancelled and the money returned.`
        : `No bets have been placed on ${what} yet.`} Everyone gets an announcement. This can't be undone.`,
      confirmLabel: known && n ? `Move the line and cancel ${n} bet${n > 1 ? 's' : ''}` : 'Move the line',
      cancelLabel: 'Keep the old line',
      danger: !known || n > 0,
    })) return
    await act(update, `Line moved and announced.${!known || n ? ' Bets on the old line are cancelled, and those players are being told to bet again.' : ''}`)
  }

  // The one thing Kevin most likely wants to do with this game right now.
  const next = g.status === 'draft' ? <button onClick={() => setStatus('open', `${matchup(g)} is open for betting.`)}>Open betting</button>
    : status === 'open' ? <button onClick={async () => (await ask({
        title: `Lock betting on ${matchup(g)} now?`,
        body: 'Betting also locks by itself at kickoff. Locking early stops new bets right away.',
        confirmLabel: 'Lock now',
        cancelLabel: 'Leave open',
      })) && setStatus('locked', 'Betting locked.')}>Lock now</button>
    : status === 'locked' ? <button className={likelyOver ? 'primary' : ''} onClick={() => { setScoring(!scoring); setEditing(false) }}>Enter score</button>
    : null

  return (
    <div className="admin-game">
      <div className="game-line">
        <div className="game-info">
          <b>{matchup(g)}</b> <span className={'tag st-' + tag}>{tag}</span>
          <div className="muted small">{kickoffText(g.kickoff)}</div>
          <div className="muted small">
            {g.spread === null ? 'No spread' : g.spread === 0 ? "Pick'em" : `${g.spread < 0 ? g.home_team : g.away_team} by ${Math.abs(g.spread)}`} · O/U {g.total ?? '—'}
            {g.status === 'final' && <> · <b className="final-score">Final {g.away_score}-{g.home_score}</b></>}
          </div>
        </div>
        <div className="game-actions">
          {next}
          <button className="link" aria-expanded={editing} onClick={() => { setEditing(!editing); setScoring(false) }}>{editing ? 'Close' : 'Edit'}</button>
        </div>
      </div>
      {scoring && !editing && (
        <div className="edit score-entry">
          {feed && (
            <p className="ls-feed">
              <span>Score feed: <b>{g.away_team} {feed.away_score}, {g.home_team} {feed.home_score}</b> ({feed.state === 'post' ? 'final' : `still playing, ${feed.detail}`})</span>
              {feed.state !== 'post' && <span className="muted small">Wait for the final before saving.</span>}
            </p>
          )}
          <div className="row wrap">
            <label>{g.away_team}<input inputMode="numeric" autoFocus value={away} onChange={(e) => setAway(e.target.value)} /></label>
            <label>{g.home_team}<input inputMode="numeric" value={home} onChange={(e) => setHome(e.target.value)} /></label>
            <button className="primary" disabled={away === '' || home === ''} onClick={saveScore}>Save final score</button>
          </div>
        </div>
      )}
      {editing && (
        <div className="edit">
          <div className="row wrap">
            <SpreadInput away={g.away_team} home={g.home_team} value={spread} onChange={setSpread} />
            <label>O/U<input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></label>
            <button disabled={!linesChanged} onClick={saveLines}>Save lines</button>
          </div>
          <div className="row wrap">
            <KickoffPicker value={kickoff} onChange={setKickoff} />
            <button disabled={!kickoffChanged} onClick={() => act(() => supabase.from('games').update({ kickoff: new Date(kickoff).toISOString() }).eq('id', g.id), `Kickoff for ${matchup(g)} moved to ${kickoffText(new Date(kickoff).toISOString())}.`)}>Save kickoff</button>
          </div>
          {!hasStarted(g) && (g.kickoff_auto === false ? (
            <p className="muted small">You set this kickoff by hand, so schedule changes won't move it.{' '}
              <button className="link" onClick={() => act(() => supabase.from('games').update({ kickoff_auto: true }).eq('id', g.id), `${matchup(g)} follows the NFL schedule again. If the time is different, it changes in a minute or two.`)}>Follow the schedule</button>
            </p>
          ) : <p className="muted small">If the game is delayed or moved, this updates by itself. Saving your own time turns that off for this game.</p>)}
          <div className="row wrap">
            <label>Round
              <select value={roundId} onChange={(e) => setRoundId(Number(e.target.value))}>
                {rounds.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            <button disabled={roundId === g.round_id} onClick={() => act(() => supabase.from('games').update({ round_id: roundId }).eq('id', g.id), `${matchup(g)} moved to the ${rounds.find((r) => r.id === roundId)?.name ?? 'new round'}.`)}>Save round</button>
          </div>
          <div className="row wrap">
            {g.status !== 'open' && g.status !== 'final' && <button onClick={() => setStatus('open')}>Open betting</button>}
            {g.status === 'open' && <button onClick={() => setStatus('locked')}>Lock betting now</button>}
            {g.status === 'open' && <button onClick={() => setStatus('draft')}>Hide (back to draft)</button>}
          </div>
          <div className="row wrap">
            <label>{g.away_team}<input inputMode="numeric" value={away} onChange={(e) => setAway(e.target.value)} /></label>
            <label>{g.home_team}<input inputMode="numeric" value={home} onChange={(e) => setHome(e.target.value)} /></label>
            <button className="primary" disabled={away === '' || home === ''} onClick={saveScore}>{g.status === 'final' ? 'Correct final score' : 'Enter final score'}</button>
            {g.status === 'final' && <button onClick={async () => (await ask({
              title: `Undo the final score for ${matchup(g)}?`,
              body: 'Every bet on this game goes back to pending until you enter the score again.',
              confirmLabel: 'Undo final score',
              cancelLabel: 'Keep score',
            })) && act(() => supabase.rpc('reopen_game', { p_game: g.id }), 'Score cleared.')}>Undo final</button>}
          </div>
          <button className="link danger" onClick={async () => (await ask({
            title: `Delete ${matchup(g)}?`,
            body: 'This also deletes every bet on this game. It cannot be undone.',
            confirmLabel: 'Delete game',
            cancelLabel: 'Keep game',
            danger: true,
          })) && act(() => supabase.from('games').delete().eq('id', g.id), 'Game deleted.')}>Delete game</button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function EnterBet({ data, act, blocked }: Props) {
  const [player, setPlayer] = useState('')
  const [gameId, setGameId] = useState<number | ''>('')
  const [choice, setChoice] = useState('')
  const [amount, setAmount] = useState('')
  const [late, setLate] = useState(false)
  const games = data.games.filter((g) => g.status === 'open' || g.status === 'locked')
  const g = games.find((x) => x.id === gameId)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const [type, pick] = choice.split(':') as [BetType, Pick]
    const ok = await act(
      () => supabase.rpc('admin_place_bet', { p_player: player, p_game: gameId, p_type: type, p_pick: pick, p_amount: Number(amount), p_allow_late: late }),
      'Bet entered.',
    )
    if (ok) { setChoice(''); setAmount(''); setLate(false) }
  }

  return (
    <section className="card">
      <h2>Enter a bet for a player</h2>
      <p className="muted small">For bets that still come in by text. All the usual rules apply. Tick "allow after kickoff" only for a bet that was sent to you on time.</p>
      {blocked && <p className="muted small">Your view of pending bets is blocked, but you can still enter bets for anyone. You won't see their other bets, and if a bet breaks a rule that depends on them (bankroll, round minimum, both sides), it just says so without the details.</p>}
      <form className="grid-form" onSubmit={submit}>
        <label>Player
          <select required value={player} onChange={(e) => setPlayer(e.target.value)}>
            <option value="">Choose…</option>
            {data.players.filter((p) => !p.disqualified).map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
        </label>
        <label>Game
          <select required value={gameId} onChange={(e) => { setGameId(Number(e.target.value)); setChoice('') }}>
            <option value="">Choose…</option>
            {games.map((x) => <option key={x.id} value={x.id}>{matchup(x)}</option>)}
          </select>
        </label>
        <label>Pick
          <select required value={choice} onChange={(e) => setChoice(e.target.value)} disabled={!g}>
            <option value="">Choose…</option>
            {g && g.spread !== null && <option value="spread:away">{g.away_team} {line(-g.spread)}</option>}
            {g && g.spread !== null && <option value="spread:home">{g.home_team} {line(g.spread)}</option>}
            {g && g.total !== null && <option value="total:over">Over {g.total}</option>}
            {g && g.total !== null && <option value="total:under">Under {g.total}</option>}
          </select>
        </label>
        <label>Amount<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} /> Allow after kickoff</label>
        <button className="primary">Enter bet</button>
      </form>
    </section>
  )
}

// ---------------------------------------------------------------------------

function AllBets({ data, act, blocked }: Props) {
  const [bets, setBets] = useState<Bet[]>([])
  const [filter, setFilter] = useState('')
  const [gameFilter, setGameFilter] = useState<number | ''>('')
  useEffect(() => {
    supabase.from('bets').select('*').order('created_at', { ascending: false }).then(({ data }) => setBets(data ?? []))
  }, [data.version])
  const name = (id: string) => data.players.find((p) => p.id === id)?.display_name ?? '?'
  const shown = bets.filter((b) => (!filter || b.player_id === filter) && (!gameFilter || b.game_id === gameFilter))
  const [menu, setMenu] = useState<number | null>(null)
  // Newest kickoff first, so the game being played (or about to be) is at the top.
  const games = data.games.filter((g) => shown.some((b) => b.game_id === g.id)).sort((a, b) => b.kickoff.localeCompare(a.kickoff))

  const row = (b: Bet, g: Game) => {
    const st = betStatus(b, g)
    return (
      <li key={b.id} className="bet-row">
        <span>
          <b>{name(b.player_id)}</b> {betLabel(b, g)}
          <div className="muted small">{shortWhen(b.created_at)}{b.entered_by && <span className="tag">admin</span>}</div>
        </span>
        <span className="num">
          {money(b.amount)}
          <div className={'small ' + st.cls}>{st.text}{b.result !== 'pending' && b.result !== 'void' && ` ${signedMoney(b.net)}`}</div>
        </span>
        <button className="more-btn" aria-label={`Actions for ${name(b.player_id)}'s bet`} aria-expanded={menu === b.id} onClick={() => setMenu(menu === b.id ? null : b.id)}>⋯</button>
        {menu === b.id && <div className="row-actions">
          {b.result !== 'void'
            ? <button className="link danger" onClick={async () => (await ask({
                title: `Void ${name(b.player_id)}'s ${money(b.amount)} bet?`,
                body: `${betLabel(b, g)} (${matchup(g)}). It stops counting and the money goes back to the player.`,
                confirmLabel: 'Void bet',
                cancelLabel: 'Keep bet',
                danger: true,
              })) && act(() => supabase.from('bets').update({ result: 'void', net: 0 }).eq('id', b.id), 'Bet voided.')}>Void this bet</button>
            : <button className="link danger" onClick={async () => (await ask({
                title: `Delete ${name(b.player_id)}'s voided bet?`,
                body: `${betLabel(b, g)} (${matchup(g)}). It disappears from every list. This cannot be undone.`,
                confirmLabel: 'Delete bet',
                cancelLabel: 'Keep it',
                danger: true,
              })) && act(() => supabase.from('bets').delete().eq('id', b.id), 'Bet deleted.')}>Delete this bet</button>}
        </div>}
      </li>
    )
  }

  return (
    <section className="card">
      <div className="spread-row">
        <h2>All bets ({shown.length})</h2>
        <div className="row">
          <select aria-label="Game" value={gameFilter} onChange={(e) => setGameFilter(e.target.value ? Number(e.target.value) : '')}>
            <option value="">All games</option>
            {[...data.games].sort((a, b) => b.kickoff.localeCompare(a.kickoff)).map((g) => <option key={g.id} value={g.id}>{matchup(g)}</option>)}
          </select>
          <select aria-label="Player" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Everyone</option>
            {data.players.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
        </div>
      </div>
      {games.map((g) => {
        const list = shown.filter((b) => b.game_id === g.id)
        const started = hasStarted(g)
        return (
          <div key={g.id} className="group">
            <h3>{started && g.status !== 'final' && <span className="live-dot" aria-hidden="true" />}{matchup(g)} <span className="muted small">{kickoffText(g.kickoff)}</span></h3>
            {started
              ? <ul className="list">{list.map((b) => row(b, g))}</ul>
              : (
                <details className="unstarted">
                  <summary>{blocked
                    ? `Other players' bets are hidden from you until kickoff · show your own (${list.length})`
                    : `${list.length} bet${list.length > 1 ? 's' : ''} hidden until kickoff · show to fix a mistake`}</summary>
                  <ul className="list">{list.map((b) => row(b, g))}</ul>
                </details>
              )}
          </div>
        )
      })}
      {shown.length === 0 && <p className="muted">No bets match.</p>}
    </section>
  )
}

// ---------------------------------------------------------------------------

/** Emails an invited player a link to the app (Supabase function send-invite, sent through Resend). True when sent, else the reason. */
async function sendInvite(email: string): Promise<true | string> {
  const { data, error } = await supabase.functions.invoke('send-invite', { body: { email } })
  if (error) {
    const body = await (error as { context?: Response }).context?.json?.().catch(() => null)
    return body?.error ?? errText(error)
  }
  return data?.ok ? true : (data?.error ?? 'unknown error')
}

function Players({ data, act, meId, setMsg, players, names }: Props & { players: Player[]; names: Map<string, PlayerName> }) {
  const [email, setEmail] = useState('')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [moniker, setMoniker] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [sendEmail, setSendEmail] = useState(true)
  const [invites, setInvites] = useState<{ email: string; display_name: string; is_admin: boolean; player_id?: string | null; first_name?: string | null; last_name?: string | null; moniker?: string | null; paid?: boolean }[]>([])
  const [adj, setAdj] = useState<Adjustment[]>([])
  const [adjPlayer, setAdjPlayer] = useState('')
  const [adjAmount, setAdjAmount] = useState('')
  const [adjReason, setAdjReason] = useState('')
  // Pool-wide: unpaid players can't close the pay banner.
  const [nagLocked, setNagLocked] = useState(false)

  useEffect(() => {
    supabase.from('pool_settings').select('*').limit(1).then(({ data }) => setNagLocked(Boolean((data?.[0] as { pay_nag_locked?: boolean } | undefined)?.pay_nag_locked)))
    supabase.from('invites').select('*').order('display_name').then(({ data }) => setInvites(data ?? []))
    supabase.from('adjustments').select('*').order('created_at', { ascending: false }).then(({ data }) => setAdj(data ?? []))
  }, [data.version])

  const pname = (id: string) => data.players.find((p) => p.id === id)?.display_name ?? '?'

  return (
    <>
      <section className="card">
        <h2>Invite a player</h2>
        <form className="invite-form" onSubmit={async (e) => {
          e.preventDefault()
          const addr = email.trim().toLowerCase()
          const name = `${first.trim()} ${last.trim()}`
          const ok = await act(() => supabase.from('invites').insert({ email: addr, first_name: first, last_name: last, moniker, display_name: moniker.trim() || name }), `Invited ${name}. They can sign in with ${email}.`)
          if (!ok) return
          setEmail(''); setFirst(''); setLast(''); setMoniker('')
          if (sendEmail) {
            const sent = await sendInvite(addr)
            setMsg(sent === true
              ? { ok: true, text: `Invited ${name} and emailed them a link to ${email}.` }
              : { ok: false, text: `Invited ${name}, but the invite email didn't send: ${sent}. They can still sign in at the app with ${email}.` })
          }
        }}>
          <input required placeholder="First name" aria-label="First name" value={first} onChange={(e) => setFirst(e.target.value)} />
          <input required placeholder="Last name" aria-label="Last name" value={last} onChange={(e) => setLast(e.target.value)} />
          <input className="wide" placeholder="Moniker (optional)" aria-label="Moniker (optional)" maxLength={MONIKER_MAX} value={moniker} onChange={(e) => setMoniker(e.target.value)} />
          <input className="wide" required type="email" placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="check wide"><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Email them an invite</label>
          <button className="primary wide">Invite</button>
        </form>
        <p className="muted small">Other players see the moniker, and can tap the player to see the real name. Without a moniker, they see the first name and last initial. Players can change their moniker on My bets.</p>
        <p className="muted small">Invited people sign in on the app with that email. Nobody else can get in. The invite email has a link to the app and tells them which email to sign in with.</p>
        <ul className="list">
          {invites.filter((i) => !i.player_id).map((i) => (
            <li key={i.email}><span>{i.display_name}{i.moniker && fullName(i) && ` (${fullName(i)})`} <span className="muted small">{i.email} · hasn't signed in yet</span></span>
              <label className="check"><input type="checkbox" aria-label={`${i.display_name} paid`} checked={Boolean(i.paid)} onChange={(e) => { const paid = e.target.checked; act(() => supabase.from('invites').update({ paid }).eq('email', i.email)) }} /> Paid</label>
              <button className="link" onClick={async () => {
                const sent = await sendInvite(i.email)
                setMsg(sent === true ? { ok: true, text: `Emailed ${i.display_name} another invite.` } : { ok: false, text: `The invite email didn't send: ${sent}.` })
              }}>email again</button>
              <button className="link danger" onClick={async () => (await ask({
                title: `Remove ${i.display_name}'s invite?`,
                body: `${i.email} won't be able to sign in unless you invite them again.`,
                confirmLabel: 'Remove invite',
                cancelLabel: 'Keep invite',
                danger: true,
              })) && act(() => supabase.from('invites').delete().eq('email', i.email))}>remove</button></li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Players ({data.players.length})</h2>
        <table className="board">
          <thead><tr><th>Name</th><th>Paid</th><th>Admin</th><th>DQ</th><th>Chet</th></tr></thead>
          <tbody>
            {players.map((p) => (
              <Fragment key={p.id}>
              <tr>
                <td>{p.display_name}
                  {names.has(p.id) && fullName(names.get(p.id)) !== p.display_name && <span className="muted small nm-real">{fullName(names.get(p.id)) || 'No real name yet'}</span>}
                  {!p.is_bot && <button className="link small" aria-label={`Edit ${p.display_name}'s names`} aria-expanded={editing === p.id} onClick={() => setEditing(editing === p.id ? null : p.id)}>edit</button>}</td>
                <td><label className="cb"><input type="checkbox" aria-label={`${p.display_name} paid`} checked={p.paid} onChange={(e) => act(() => supabase.from('players').update({ paid: e.target.checked }).eq('id', p.id))} /></label></td>
                <td><label className="cb"><input type="checkbox" aria-label={`${p.display_name} is a commissioner`} checked={p.is_admin} onChange={async (e) => {
                  const on = e.target.checked
                  if (await ask({
                    title: on ? `Make ${p.display_name} a commissioner?` : `Remove ${p.display_name} as a commissioner?`,
                    body: on ? 'They will see the Admin tab and can change games, bets, players and penalties.' : 'They lose the Admin tab and go back to being a regular player.',
                    confirmLabel: on ? 'Make commissioner' : 'Remove commissioner',
                    cancelLabel: 'Cancel',
                    danger: !on,
                  })) act(() => supabase.from('players').update({ is_admin: on }).eq('id', p.id), on ? `${p.display_name} is now a commissioner.` : `${p.display_name} is no longer a commissioner.`)
                }} /></label></td>
                <td><label className="cb"><input type="checkbox" aria-label={`${p.display_name} disqualified`} checked={p.disqualified} onChange={async (e) => {
                  const on = e.target.checked
                  if (await ask({
                    title: on ? `Disqualify ${p.display_name}?` : `Reinstate ${p.display_name}?`,
                    body: on ? 'They can no longer bet and drop out of the rankings. You can undo this.' : 'They can bet again and return to the rankings.',
                    confirmLabel: on ? 'Disqualify' : 'Reinstate',
                    cancelLabel: 'Cancel',
                    danger: on,
                  })) act(() => supabase.from('players').update({ disqualified: on }).eq('id', p.id), on ? `${p.display_name} is disqualified.` : `${p.display_name} is reinstated.`)
                }} /></label></td>
                <td><select className="chet-cap" aria-label={`How hard Chet goes on ${p.display_name}`} value={chetCap(p)} onChange={(e) => {
                  const v = e.target.value || null
                  act(() => supabase.from('players').update({ chet_heat: v }).eq('id', p.id), `Chet on ${p.display_name}: ${v ? v[0].toUpperCase() + v.slice(1) + ' at most' : 'pool setting'}.`)
                }}>
                  <option value="">Pool</option>
                  <option value="mild">Mild</option>
                  <option value="salty">Salty</option>
                  <option value="savage">Savage</option>
                </select></td>
              </tr>
              {editing === p.id && <tr><td colSpan={5}>
                <NameEditor player={p} name={names.get(p.id)} onClose={() => setEditing(null)}
                  onSave={(n) => act(() => supabase.from('player_names').upsert(n), 'Names saved.')} />
              </td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
        <p className="muted small">{data.players.filter((p) => p.paid).length} of {data.players.length} paid. Chet: Mild, Salty or Savage caps how hard Chet goes on that player, whatever the pool's heat dial says. Savage keeps the swearing off them.</p>
        <label className="check">
          <input type="checkbox" checked={nagLocked} onChange={async (e) => {
            const on = e.target.checked
            if (await act(() => supabase.from('pool_settings').update({ pay_nag_locked: on }).eq('id', true),
              on ? 'Unpaid players can no longer close the pay banner.' : 'Unpaid players can close the pay banner for 8 hours at a time.')) setNagLocked(on)
          }} />
          {' '}Unpaid players can't close the "pay Kevin" banner
        </label>
        <p className="muted small">Off: the banner has an X that hides it for 8 hours. On: it stays up until you tick Paid.</p>
      </section>

      <BetAccess data={data} act={act} meId={meId} />

      <section className="card">
        <h2>Adjust a bankroll</h2>
        <form className="grid-form" onSubmit={async (e) => {
          e.preventDefault()
          if (await act(() => supabase.from('adjustments').insert({ player_id: adjPlayer, amount: Number(adjAmount), reason: adjReason.trim(), kind: 'manual' }), 'Adjustment saved.')) { setAdjAmount(''); setAdjReason('') }
        }}>
          <label>Player
            <select required value={adjPlayer} onChange={(e) => setAdjPlayer(e.target.value)}>
              <option value="">Choose…</option>
              {data.players.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
            </select>
          </label>
          <label>Amount (+/-)<input required inputMode="decimal" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} placeholder="-25" /></label>
          <label>Reason (players see this)<input required value={adjReason} onChange={(e) => setAdjReason(e.target.value)} /></label>
          <button className="primary">Save</button>
        </form>
        <ul className="list">
          {adj.map((a) => (
            <li key={a.id}><span><b>{pname(a.player_id)}</b> {a.reason}</span>
              <span className="num">{signedMoney(a.amount)} <button className="link danger" onClick={async () => (await ask({
                title: `Remove this adjustment for ${pname(a.player_id)}?`,
                body: `${signedMoney(a.amount)}: ${a.reason}`,
                confirmLabel: 'Remove adjustment',
                cancelLabel: 'Keep it',
                danger: true,
              })) && act(() => supabase.from('adjustments').delete().eq('id', a.id))}>remove</button></span></li>
          ))}
        </ul>
      </section>
    </>
  )
}

/** Lets one commissioner stop another from seeing bets on games that haven't kicked off. */
function BetAccess({ data, act, meId }: { data: PoolData; act: Act; meId: string }) {
  const admins = data.players.filter((p) => p.is_admin) as Blockable[]
  const name = (id?: string | null) => data.players.find((p) => p.id === id)?.display_name ?? 'another commissioner'
  const set = async (p: Blockable, on: boolean) => {
    if (!(await ask({
      title: on ? `Block ${p.display_name} from seeing pending bets?` : `Let ${p.display_name} see pending bets again?`,
      body: on
        ? `${p.display_name} stays a commissioner, but until a game kicks off sees only their own bets on it, like any player. They can still enter bets for players, but can't change who is a commissioner. Only another commissioner can undo this, not ${p.display_name}. You can do this even while you're blocked yourself.`
        : `${p.display_name} will again be able to see and fix every bet, including bets on games that haven't kicked off.`,
      confirmLabel: on ? `Block ${p.display_name}` : `Unblock ${p.display_name}`,
      cancelLabel: 'Cancel',
      danger: on,
    }))) return
    act(() => supabase.rpc('set_bets_block', { p_player: p.id, p_blocked: on }),
      on ? `${p.display_name} can no longer see other players' pending bets.` : `${p.display_name} can see pending bets again.`)
  }
  return (
    <section className="card">
      <h2>Who can see pending bets</h2>
      <p className="muted small">Commissioners can see bets before kickoff, to fix mistakes. Commissioners who are still in the running can block each other here, even while blocked themselves, so you can all be blocked at once. Nobody can unblock themselves: to fix a bet, another commissioner unblocks you.</p>
      {admins.length < 2
        ? <p className="muted">This needs at least two commissioners. Tick Admin for a second person above first.</p>
        : (
          <ul className="list">
            {admins.map((p) => (
              <li key={p.id}>
                <span>
                  <b>{p.display_name}</b>{p.id === meId && ' (you)'}
                  <div className="muted small">{p.bets_blocked ? `Blocked by ${name(p.bets_blocked_by)}` : 'Can see pending bets'}</div>
                </span>
                {p.id === meId
                  ? <span className="muted small">{p.bets_blocked ? 'Only another commissioner can unblock you' : ''}</span>
                  : <button className={p.bets_blocked ? '' : 'warn-btn'} onClick={() => set(p, !p.bets_blocked)}>{p.bets_blocked ? 'Unblock' : 'Block'}</button>}
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

// ---------------------------------------------------------------------------

type PenaltyNote = { ok: boolean; text: string }

function Rounds({ data, act, setMsg }: Props) {
  const [penalties, setPenalties] = useState<Adjustment[]>([])
  // What the last charge did when it left no penalty rows to list: an error, or nobody charged.
  const [notes, setNotes] = useState<Record<number, PenaltyNote | undefined>>({})
  useEffect(() => {
    supabase.from('adjustments').select('*').eq('kind', 'penalty').order('created_at').then(({ data }) => { if (data) setPenalties(data) })
  }, [data.version])
  return (
    <section className="card">
      <h2>Rounds</h2>
      <p className="muted small">Charge penalties after a round's last game kicks off. It charges everyone whose bets in that round add up to less than the minimum (going all-in counts as meeting it). Running it again is safe and just redoes it.</p>
      {data.rounds.map((r) => (
        <RoundRow key={r.id} r={r} act={act} players={data.players} charged={penalties.filter((a) => a.round_id === r.id)} note={notes[r.id]} onPenalties={async () => {
          if (!(await ask({
            title: `Charge ${r.name} penalties?`,
            body: r.disqualify_on_miss
              ? `Everyone whose ${r.name} bets add up to less than ${money(r.min_bet)} will be disqualified. Players who went all-in are skipped.`
              : `Everyone whose ${r.name} bets add up to less than ${money(r.min_bet)} loses ${money(r.missed_penalty)}. Players who went all-in are skipped. Running it again replaces earlier penalties for this round.`,
            confirmLabel: 'Charge penalties',
            cancelLabel: 'Not yet',
            danger: true,
          }))) return
          const { data: rows, error } = await supabase.rpc('apply_missed_bet_penalties', { p_round: r.id })
          const note = (n?: PenaltyNote) => setNotes((all) => ({ ...all, [r.id]: n }))
          setMsg(null)
          if (error) return note({ ok: false, text: errText(error) })
          const list = (rows as { player_name: string; outcome: string }[]) ?? []
          note(list.length ? undefined : { ok: true, text: r.disqualify_on_miss ? 'Nobody new was disqualified.' : 'Nobody was charged.' })
          data.reload()
        }} />
      ))}
    </section>
  )
}

function RoundRow({ r, act, players, charged, note, onPenalties }: {
  r: PoolData['rounds'][number]; act: Act; players: Player[]; charged: Adjustment[]; note?: PenaltyNote; onPenalties: () => void
}) {
  const [min, setMin] = useState(String(r.min_bet))
  const [pen, setPen] = useState(String(r.missed_penalty))
  const [dq, setDq] = useState(r.disqualify_on_miss)
  // Disqualifying isn't recorded per round, so a round that disqualifies lists everyone who is out.
  const out = r.disqualify_on_miss ? players.filter((p) => p.disqualified) : []
  return (
    <div className="admin-game">
      <b>{r.name}</b>
      <div className="row wrap">
        <label>Round minimum<input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></label>
        <label>Missed-bet penalty<input inputMode="decimal" value={pen} onChange={(e) => setPen(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={dq} onChange={(e) => setDq(e.target.checked)} /> Disqualify if missed</label>
        <button className="primary" onClick={() => act(() => supabase.from('rounds').update({ min_bet: Number(min), missed_penalty: Number(pen), disqualify_on_miss: dq }).eq('id', r.id), `${r.name} saved.`)}>Save</button>
        <button className="warn-btn" onClick={onPenalties}>Charge penalties…</button>
      </div>
      <div role="status">
        {note && <p className={note.ok ? 'pen-note' : 'pen-note error'}>{note.text}</p>}
        {charged.length > 0 && (
          <div className="pen-charged">
            <b>Penalties charged</b> <span className="muted small">{shortWhen(charged[charged.length - 1].created_at)}</span>
            <ul className="list">
              {charged.map((a) => (
                <li key={a.id}><span>{players.find((p) => p.id === a.player_id)?.display_name ?? 'Unknown player'}</span><b className="num">{signedMoney(a.amount)}</b></li>
              ))}
            </ul>
          </div>
        )}
        {out.length > 0 && (
          <div className="pen-charged">
            <b>Disqualified from the pool</b>
            <ul className="list">{out.map((p) => <li key={p.id}>{p.display_name}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------

function News({ data, act }: Props) {
  const [body, setBody] = useState('')
  const [items, setItems] = useState<{ id: number; body: string; created_at: string }[]>([])
  useEffect(() => {
    supabase.from('announcements').select('*').order('created_at', { ascending: false }).then(({ data }) => setItems(data ?? []))
  }, [data.version])
  return (
    <section className="card">
      <h2>Post an announcement</h2>
      <p className="muted small">Shows at the top of everyone's Standings page.</p>
      <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => supabase.from('announcements').insert({ body: body.trim() }), 'Posted.')) setBody('') }}>
        <textarea required rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Wild Card lines are out! Bets close at each kickoff." />
        <button className="primary">Post</button>
      </form>
      <ul className="list">
        {items.map((n) => (
          <li key={n.id}><span>{n.body} <span className="muted small">{shortWhen(n.created_at)}</span></span>
            <button className="link danger" onClick={async () => (await ask({
              title: 'Delete this announcement?',
              body: n.body,
              confirmLabel: 'Delete',
              cancelLabel: 'Keep it',
              danger: true,
            })) && act(() => supabase.from('announcements').delete().eq('id', n.id))}>delete</button></li>
        ))}
      </ul>
    </section>
  )
}

/** Chet the cashier: on or off, how hard he goes (the heat dial), and players Kevin wants him to go easier on. */
function ChetAdmin({ data, act }: { data: PoolData; act: Act }) {
  const [on, setOn] = useState(true)
  const [heat, setHeat] = useState<Heat>('salty')
  useEffect(() => {
    supabase.from('pool_settings').select('*').limit(1).then(({ data: d }) => {
      const s = (d?.[0] ?? {}) as { chet_on?: boolean; chet_heat?: Heat }
      setOn(s.chet_on !== false)
      setHeat(s.chet_heat ?? 'salty')
    })
  }, [data.version])
  const HEATS: [Heat, string][] = [['mild', 'Mild'], ['salty', 'Salty'], ['savage', 'Savage'], ['nofilter', 'No filter']]
  return (
    <section className="card">
      <h2>Chet the cashier</h2>
      <label className="check">
        <input type="checkbox" checked={on} onChange={async (e) => {
          const v = e.target.checked
          if (await act(() => supabase.from('pool_settings').update({ chet_on: v }).eq('id', true), v ? 'Chet is back at the window.' : 'Chet is off. Plain receipts and storylines only.')) setOn(v)
        }} />
        {' '}Chet is on
      </label>
      <p className="muted small">Off: plain receipts and storylines, no quips, no greetings.</p>
      <div className="seg" role="radiogroup" aria-label="Heat dial">
        {HEATS.map(([k, l]) => (
          <button key={k} role="radio" aria-checked={heat === k} className={heat === k ? 'on' : ''} onClick={async () => {
            if (heat !== k && await act(() => supabase.from('pool_settings').update({ chet_heat: k }).eq('id', true), `Heat dial set to ${l}.`)) setHeat(k)
          }}>{l}</button>
        ))}
      </div>
      <p className="muted small">How hard Chet trash-talks everyone. New greetings, the live strip and receipts use it from now on. No filter: Chet swears and is a real asshole about bets, picks and standings (still no slurs, nothing about race, religion, sexuality, health or family). To go easier on someone, set Mild, Salty or Savage in the Chet column of the table on the Players page.</p>
    </section>
  )
}
