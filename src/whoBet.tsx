/* "Who bet what" for a big pool: each line as a money bar, the top bets on each side face to face,
   every name on a side grouped by bet size, and a box to find one player. Only bets on games that have
   kicked off ever reach this. */
import { useState } from 'react'
import type { Bet, Game, Pick, Player, Standing } from './types'
import { betLabel, money, resultText } from './format'
import { outcomeLabel } from './whatif'
import { betNow, mergeBets, nowChip, type LiveScore } from './liveScores'
import './r7.css'

const SIDE_COLORS: Record<Pick, string> = { away: '#2b3542', home: '#5d6b7b', over: '#8a4b00', under: '#33468a' }
const TOP = 5

type Entry = { id: string; name: string; usd: number; me: boolean; note?: string }
type Side = { p: Pick; key: string; label: string; people: Entry[]; usd: number; mine: boolean; now: 1 | -1 | 0 | null }

/** The side's own line at the posted number, to say whether it is winning right now. */
function sideNow(g: Game, type: 'spread' | 'total', p: Pick, s?: LiveScore) {
  if (!s) return null
  const l = type === 'total' ? Number(g.total) : p === 'home' ? Number(g.spread) : -Number(g.spread)
  return betNow({ bet_type: type, pick: p, line: l } as Bet, s)
}

function sidesFor(g: Game, type: 'spread' | 'total', bets: Bet[], rows: Standing[], me: Player, s?: LiveScore): Side[] {
  const name = (id: string) => rows.find((r) => r.player_id === id)?.display_name ?? '?'
  return ((type === 'spread' ? ['away', 'home'] : ['over', 'under']) as Pick[]).map((p) => {
    // One entry per player, adding up a player's bets on the same side.
    const m = new Map<string, number>()
    const res = new Map<string, Bet['result']>()
    for (const b of bets) {
      if (b.game_id !== g.id || b.bet_type !== type || b.pick !== p || b.result === 'void') continue
      m.set(b.player_id, (m.get(b.player_id) ?? 0) + Number(b.amount))
      res.set(b.player_id, b.result)
    }
    const now = sideNow(g, type, p, s)
    // After a line move a bet can settle differently from its side at the posted number; say so by the name.
    const want = now === 1 ? 'win' : now === -1 ? 'loss' : 'push'
    const people = [...m].map(([id, usd]) => {
      const r = res.get(id)
      return { id, usd, name: id === me.id ? 'You' : name(id), me: id === me.id,
        note: s?.state === 'final' && r && r !== 'pending' && r !== want ? resultText[r].toLowerCase() : undefined }
    })
      .sort((a, b) => b.usd - a.usd || a.name.localeCompare(b.name))
    return { p, key: `${type}:${p}`, label: outcomeLabel(g, `${g.id}:${type}`, p, true).replace(/ cover$/, ''), people,
      usd: people.reduce((t, x) => t + x.usd, 0), mine: people.some((x) => x.me), now }
  })
}

const plural = (n: number) => `${n} player${n === 1 ? '' : 's'}`

/** The biggest bets on a side, always including you if you're on it. */
function topOf(x: Side) {
  const top = x.people.slice(0, TOP)
  const me = x.people.find((e) => e.me)
  if (me && !top.includes(me)) top.splice(TOP - 1, 1, me)
  return top
}

/** "$75  Mike, Alex A., You" lines, biggest bets first. */
function Grouped({ x, onClose }: { x: Side; onClose: () => void }) {
  const groups: [number, Entry[]][] = []
  for (const e of x.people) {
    const last = groups[groups.length - 1]
    if (last && last[0] === e.usd) last[1].push(e)
    else groups.push([e.usd, [e]])
  }
  return (
    <div className="wb-all">
      <div className="wb-all-head"><b>{x.label}</b><span className="muted">{plural(x.people.length)} · {money(x.usd)}</span></div>
      {groups.map(([usd, es]) => (
        <div key={usd} className="wb-grp">
          <b className="wb-amt">{money(usd)}</b>
          <span>{es.map((e, i) => <span key={e.id}>{i > 0 && ', '}<span className={e.me ? 'wb-me' : ''}>{e.name}</span>{e.note && <span className="muted"> ({e.note})</span>}</span>)}</span>
        </div>
      ))}
      <button className="link wb-back" onClick={onClose}>Back to the top {TOP}</button>
    </div>
  )
}

/** The final score of a finished game in the same shape as a live one, so a finished game can use the same view. */
export function finalScore(g: Game): LiveScore | undefined {
  if (g.status !== 'final' || g.away_score === null || g.home_score === null) return undefined
  return { game_id: g.id, away_score: Number(g.away_score), home_score: Number(g.home_score), state: 'final', detail: 'Final', updated_at: '' }
}

/** Each line of a game as a money bar, with the top bets on each side face to face. For a finished game
    (score from finalScore) the sides read Won / Lost / Push instead of With you / Against you. */
export function Tally({ g, bets, rows, me, score }: { g: Game; bets: Bet[]; rows: Standing[]; me: Player; score?: LiveScore }) {
  const done = score?.state === 'final'
  const [open, setOpen] = useState<string | null>(null)
  return (
    <>
      {(['spread', 'total'] as const).map((type) => {
        const sides = sidesFor(g, type, bets, rows, me, score)
        const total = sides[0].usd + sides[1].usd
        if (!total) return null
        const mineAt = sides.findIndex((x) => x.mine)
        const all = sides.find((x) => x.key === open && x.people.length > 0)
        // On a line you bet, the sides read "With you" / "Against you".
        const head = (x: Side, i: number) => done ? `${x.now === 1 ? 'Won' : x.now === -1 ? 'Lost' : 'Push'} · ${x.label}`
          : mineAt < 0 ? x.label : mineAt === i ? 'With you' : 'Against you'
        return (
          <div key={type} className="tally">
            <div className="tally-lbl">{type === 'spread' ? 'Spread' : 'Total points'}</div>
            <div className="tug">
              {sides.map((x, i) => {
                const n = x.people.length
                // A thin slice can't fit the full wording, so it gets the short "3 · $40".
                const narrow = n > 0 && x.usd / total < 0.3
                return (
                  <button key={x.p} className={(i ? 'r' : '') + (narrow ? ' narrow' : '')} disabled={!n} aria-pressed={open === x.key}
                    aria-label={`${x.label}: ${plural(n)}, ${money(x.usd)}${x.mine ? ', including you' : ''}. Show everyone on this side.`}
                    style={{ flexGrow: x.usd / total, background: n ? SIDE_COLORS[x.p] : undefined }}
                    onClick={() => setOpen(open === x.key ? null : x.key)}>
                    <b>{x.label}{x.mine && <span className="tug-you">You</span>}</b>
                    <span>{!n ? 'nobody' : narrow ? <>{n} · {money(x.usd)}</> : <>{plural(n)} · {money(x.usd)}</>}</span>
                  </button>
                )
              })}
            </div>
            {all
              ? <Grouped x={all} onClose={() => setOpen(null)} />
              : (
                <div className="wb-cols">
                  {sides.map((x, i) => (
                    <div key={x.p} className={'wb-col' + (done ? (x.now === 1 ? ' won' : x.now === -1 ? ' lost' : '') : mineAt === i ? ' with' : mineAt >= 0 ? ' against' : '')}>
                      <div className="wb-col-head">
                        <span>{head(x, i)}</span>
                        {!done && x.now === 1 && <span className="wb-win">winning now</span>}
                      </div>
                      {x.people.length === 0 && <div className="muted small">Nobody</div>}
                      {topOf(x).map((e) => (
                        <div key={e.id} className={'wb-row' + (e.me ? ' wb-me' : '')}><span>{e.name}{e.note && <span className="muted small"> ({e.note})</span>}</span><b>{money(e.usd)}</b></div>
                      ))}
                      {x.people.length > TOP && (
                        <button className="link wb-more" onClick={() => setOpen(x.key)}>+{x.people.length - TOP} more</button>
                      )}
                    </div>
                  ))}
                </div>
              )}
          </div>
        )
      })}
    </>
  )
}

/** Type part of a name to see that player's bets on the games in progress, and how each is doing. */
export function FindPlayer({ games, bets, rows, me, scores }: { games: Game[]; bets: Bet[]; rows: Standing[]; me: Player; scores: Map<number, LiveScore> }) {
  const [q, setQ] = useState('')
  const t = q.trim().toLowerCase()
  const hits = t ? rows.filter((r) => r.display_name.toLowerCase().split(/\s+/).some((w) => w.startsWith(t)) || r.display_name.toLowerCase().startsWith(t)).slice(0, 4) : []
  return (
    <div className="wb-find">
      <input type="search" placeholder="Find a player" aria-label="Find a player" value={q} onChange={(e) => setQ(e.target.value)} />
      {t && hits.length === 0 && <p className="muted small">No player matches "{q.trim()}".</p>}
      {hits.map((r) => {
        const theirs = mergeBets(bets.filter((b) => b.player_id === r.player_id))
        return (
          <div key={r.player_id} className="wb-hit">
            <b>{r.player_id === me.id ? 'You' : r.display_name}</b>
            {theirs.length === 0 && <div className="muted small">No bets on the game{games.length > 1 ? 's' : ''} in progress.</div>}
            {theirs.map((b) => {
              const g = games.find((x) => x.id === b.game_id)
              const s = scores.get(b.game_id)
              const n = s ? betNow(b, s) : null
              return (
                <div key={b.id} className="wb-row">
                  <span>{betLabel(b, g)}</span>
                  <span><b>{money(Number(b.amount))}</b>{s && <span className={nowChip(n).cls}>{nowChip(n).text}</span>}</span>
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
