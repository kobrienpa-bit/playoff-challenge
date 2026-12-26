import type { Bet, Game } from './types'

export const money = (n: number) => {
  const v = Number(n)
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })
  return (v < 0 ? '-$' : '$') + s
}

export const signedMoney = (n: number) => (Number(n) > 0 ? '+' : '') + money(n)

export const line = (n: number) => (Number(n) === 0 ? 'PK' : (n > 0 ? '+' : '') + Number(n))

export const kickoffText = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Betting is open only while the game is "open" and hasn't kicked off. */
export const isOpen = (g: Game) => g.status === 'open' && Date.now() < new Date(g.kickoff).getTime()

export const effectiveStatus = (g: Game): string => {
  if (g.status === 'open' && !isOpen(g)) return 'locked'
  return g.status
}

export const matchup = (g: Game) => `${g.away_team} @ ${g.home_team}`

export function betLabel(b: Bet, g?: Game) {
  if (b.bet_type === 'total') return `${b.pick === 'over' ? 'Over' : 'Under'} ${Number(b.line)}`
  const team = g ? (b.pick === 'home' ? g.home_team : g.away_team) : b.pick
  return `${team} ${line(b.line)}`
}

export const resultText: Record<Bet['result'], string> = {
  pending: 'Pending',
  win: 'Won',
  loss: 'Lost',
  push: 'Push',
  void: 'Void',
}

/** "2d 4h", "3h 12m", "17 min", "45 sec", counting down to kickoff. Words, so it never reads like a clock time. */
export function countdown(iso: string, now = Date.now()) {
  let sec = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000))
  const d = Math.floor(sec / 86400); sec -= d * 86400
  const h = Math.floor(sec / 3600); sec -= h * 3600
  const m = Math.floor(sec / 60); const s = sec - m * 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return m > 0 ? `${m} min` : `${s} sec`
}

/** The game has kicked off (or Kevin locked it early). */
export const hasStarted = (g: Game, now = Date.now()) => g.status === 'locked' || g.status === 'final' || now >= new Date(g.kickoff).getTime()

/** Short kickoff for labels: "1:10 PM" today, otherwise "Sun 1:10 PM". */
export const startsText = (iso: string) => {
  const d = new Date(iso)
  const today = d.toDateString() === new Date().toDateString()
  return d.toLocaleString(undefined, today ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

/** Status words for a bet: "Live" while its game is being played, "Starts 1:10 PM" before kickoff, else the result. */
export function betStatus(b: Bet, g?: Game): { text: string; cls: string } {
  if (b.result === 'void' && b.line_move_id) return { text: 'Cancelled', cls: 'res-void' }
  if (b.result !== 'pending') return { text: resultText[b.result], cls: 'res-' + b.result }
  if (!g) return { text: 'Pending', cls: 'res-pending' }
  return hasStarted(g) ? { text: 'Live', cls: 'res-live' } : { text: 'Starts ' + startsText(g.kickoff), cls: 'res-pending' }
}
