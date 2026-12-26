/* Vegas animations: bet ticket stamp, jackpot coin shower, leaderboard shuffle, score flash,
   TOUCHDOWN break-in and the BUSTED stamp. Everything here is decoration only: it never changes data,
   and with "reduce motion" turned on the animations are skipped (the information still shows). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Bet, Game } from './types'
import type { LiveScore } from './liveScores'
import { money } from './format'
import './anim.css'

const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// ---------------------------------------------------------------------------
// 1. Bet ticket: a ticket prints out and gets stamped. Tap anywhere to close; it also closes by itself.

export type Ticket = { stamp: string; pick: string; game: string; amount: string }

export function BetTicket({ t, onDone }: { t: Ticket | null; onDone: () => void }) {
  useEffect(() => {
    if (!t) return
    const id = setTimeout(onDone, calm() ? 1500 : 2600)
    return () => clearTimeout(id)
  }, [t, onDone])
  if (!t) return null
  return (
    <div className="tk-wrap" role="status" onClick={onDone}>
      <div className="tk">
        <div className="tk-head">PLAYOFF CHALLENGE · BET SLIP</div>
        <div className="tk-pick">{t.pick}</div>
        <div className="tk-game">{t.game}</div>
        <div className="tk-amt"><span>Risk</span><b>{t.amount}</b></div>
        <div className="tk-stamp">{t.stamp}</div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 2. Jackpot: the first time you look after a bet of yours settles as a win, coins shower down.
//    Only wins settled after you first saw this feature count, so old wins never set it off.

export function Jackpot({ bets, playerId }: { bets: Bet[]; playerId: string }) {
  const [won, setWon] = useState<number | null>(null)
  useEffect(() => {
    const wins = bets.filter((b) => b.player_id === playerId && b.result === 'win')
    const settled = bets.filter((b) => b.player_id === playerId && b.result !== 'pending')
    if (!settled.length) return
    const key = 'jackpotSeen:' + playerId
    const top = Math.max(...settled.map((b) => b.id))
    const seen = localStorage.getItem(key)
    localStorage.setItem(key, String(Math.max(top, Number(seen ?? 0))))
    if (seen === null) return
    const fresh = wins.filter((b) => b.id > Number(seen))
    if (fresh.length) setWon(fresh.reduce((t, b) => t + Number(b.amount), 0))
  }, [bets, playerId])
  useEffect(() => {
    if (won === null) return
    const id = setTimeout(() => setWon(null), 4200)
    return () => clearTimeout(id)
  }, [won])
  if (won === null) return null
  return (
    <div className="jp-wrap" role="status" onClick={() => setWon(null)}>
      {!calm() && Array.from({ length: 28 }, (_, i) => (
        <span key={i} className="jp-coin" aria-hidden="true"
          style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 7) * 0.12}s`, animationDuration: `${1.6 + (i % 5) * 0.25}s` }}>$</span>
      ))}
      <div className="jp-card"><div className="jp-title">WINNER!</div><div className="jp-amt">+{money(won)}</div><div className="jp-sub">Your bet cashed. Tap to close.</div></div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Leaderboard shuffle: rows carry data-flip="<id>:<rank>". When a row's rank changes, it slides from its
//    old spot to the new one and flashes green (moved up) or red (moved down). Opening a row doesn't count.

export function useFlip<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const prev = useRef(new Map<string, { rank: number; top: number }>())
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const base = box.getBoundingClientRect().top
    const now = new Map<string, { rank: number; top: number }>()
    box.querySelectorAll<HTMLElement>('[data-flip]').forEach((n) => {
      const [id, r] = n.dataset.flip!.split('|')
      const rank = Number(r)
      const top = n.getBoundingClientRect().top - base
      now.set(id, { rank, top })
      const was = prev.current.get(id)
      if (!was || was.rank === rank || calm()) return
      const up = rank < was.rank
      n.animate([{ transform: `translateY(${was.top - top}px)` }, { transform: 'translateY(0)' }], { duration: 650, easing: 'cubic-bezier(.2,.8,.2,1)' })
      n.animate([
        { boxShadow: `inset 0 0 0 2px ${up ? '#2bff88' : '#ff4d5e'}, 0 0 16px ${up ? 'rgba(43,255,136,.5)' : 'rgba(255,77,94,.5)'}` },
        { boxShadow: 'inset 0 0 0 0 transparent, 0 0 0 transparent' },
      ], { duration: 1400, easing: 'ease-out' })
    })
    prev.current = now
  })
  return ref
}

// ---------------------------------------------------------------------------
// 4. Score flash: the score flips like a split-flap board when it changes (not when the page opens).

export function Flash({ text }: { text: string }) {
  const last = useRef(text)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (last.current !== text) { last.current = text; setN((x) => x + 1) }
  }, [text])
  return <span key={n} className={n ? 'flap' : undefined}>{text}</span>
}

/** A break-in banner when someone scores in a live game: TOUCHDOWN, FIELD GOAL, SAFETY. */
export function ScoreAlert({ games, scores }: { games: Game[]; scores: Map<number, LiveScore> }) {
  const prev = useRef(new Map<number, LiveScore>())
  const [alert, setAlert] = useState<{ head: string; team: string; score: string; id: number } | null>(null)
  useEffect(() => {
    for (const g of games) {
      const s = scores.get(g.id), was = prev.current.get(g.id)
      if (!s || !was) continue
      const sides: [string, number][] = [[g.away_team, s.away_score - was.away_score], [g.home_team, s.home_score - was.home_score]]
      for (const [team, d] of sides) {
        if (d <= 0) continue
        const head = d >= 6 ? 'TOUCHDOWN' : d === 3 ? 'FIELD GOAL' : d === 2 ? 'SAFETY' : 'SCORE'
        setAlert({ head, team, score: `${g.away_team} ${s.away_score}, ${g.home_team} ${s.home_score}`, id: Date.now() })
      }
    }
    prev.current = new Map(scores)
  }, [games, scores])
  useEffect(() => {
    if (!alert) return
    const id = setTimeout(() => setAlert(null), 7000)
    return () => clearTimeout(id)
  }, [alert])
  if (!alert) return null
  return (
    <div key={alert.id} className="sa" role="status" onClick={() => setAlert(null)}>
      <b className="sa-head">{alert.head}</b><span className="sa-team">{alert.team}</span><span className="sa-score">{alert.score}</span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 5. BUSTED: a red stamp next to anyone at $0.

export function Busted() {
  return <span className="busted">BUSTED</span>
}
