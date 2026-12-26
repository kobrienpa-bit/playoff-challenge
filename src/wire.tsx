/* "The Wire": the live storylines folded into one sportsbook ticker strip, and "The Action":
   each line's money split, which opens Who bet what. Both only see bets on games that have kicked off. */
import { useState } from 'react'
import type { Bet, Game, Pick, Player } from './types'
import { matchup, money } from './format'
import { outcomeLabel } from './whatif'
import type { Story } from './summary'
import { ChetFace } from './chetUi'

/** A sportsbook tag for a headline, from what it is about. */
function tag(s: Story): [string, string] {
  const t = (s.head + ' ' + s.text).toLowerCase()
  if (t.includes('all in')) return ['ALL IN', 'gold']
  if (/(bust|out of money|ledge)/.test(t)) return ['BUBBLE', 'red']
  if (/(biggest bet|whale|big bet|biggest stake)/.test(t)) return ['WHALE', 'gold']
  if (/(climb|jump|rise|leap|surge|take over 1st|could reach)/.test(t)) return ['STEAM', 'green']
  if (/(fall|drop|slide|sink|tumble|bust)/.test(t)) return ['BAD BEAT', 'red']
  if (/(head-to-head|grudge|against|showdown| vs)/.test(t)) return ['GRUDGE', 'blue']
  return ['WIRE', 'blue']
}

const SEEN = 'wireSeen'
function readSeen(): string[] {
  try { return JSON.parse(localStorage.getItem(SEEN) ?? '[]') } catch { return [] }
}

/** Storylines as one LED ticker strip. Tap it to open them all; open, it never takes more than half the screen. */
export function Wire({ story, waiting, chet = false }: { story: Story[]; waiting: boolean; chet?: boolean }) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(readSeen)
  const items = story.slice(0, 3)
  if (!items.length && !waiting) return null
  const fresh = items.filter((s) => !seen.includes(s.head)).length
  const toggle = () => {
    if (!open && items.length) {
      const all = [...new Set([...items.map((s) => s.head), ...seen])].slice(0, 30)
      try { localStorage.setItem(SEEN, JSON.stringify(all)) } catch { /* private mode: the badge just comes back */ }
      setSeen(all)
    }
    setOpen(!open)
  }
  const run = items.map((s, i) => {
    const [t, c] = tag(s)
    return <span key={i} className="wr-item"><span className={'wr-tag ' + c}>{t}</span>{s.head}</span>
  })
  const chars = items.reduce((n, s) => n + s.head.length + 8, 0)
  return (
    <section className={'wire' + (open ? ' open' : '')} aria-label={chet ? 'Chet live' : 'Live storylines'}>
      <button className="wr-bar" aria-expanded={open} disabled={!items.length} onClick={toggle}>
        <span className="wr-lbl">{chet ? <><ChetFace size={22} />CHET LIVE</> : 'THE WIRE'}{fresh > 0 && <span className="wr-new">{fresh} NEW</span>}</span>
        <span className="wr-win" aria-hidden="true">
          {items.length
            ? <span className="wr-run" style={{ animationDuration: Math.max(12, chars * 0.22) + 's' }}>{run}{run}</span>
            : <span className="wr-item wr-wait">{chet ? 'Chet is counting the money…' : "Writing tonight's storylines…"}</span>}
        </span>
        <span className="sr-only">{items.length ? items.map((s) => s.head).join('. ') + (open ? '' : '. Tap to read.') : 'Writing the storylines.'}</span>
        {items.length > 0 && <span className="wr-chev" aria-hidden="true">{open ? '▴' : '▾'}</span>}
      </button>
      {open && (
        <ul className="wr-body">
          {items.map((s, i) => {
            const [t, c] = tag(s)
            return <li key={i}><span className={'wr-tag ' + c}>{t}</span><b>{s.head}</b><p>{s.text}</p></li>
          })}
        </ul>
      )}
    </section>
  )
}

/** Each line's money split, like a sportsbook's betting percentages, with your side marked. Tapping opens Who bet what. */
export function ActionBoard({ games, bets, me, onOpen }: { games: Game[]; bets: Bet[]; me: Player; onOpen: () => void }) {
  const live = bets.filter((b) => b.result !== 'void')
  const players = new Set(live.map((b) => b.player_id)).size
  const total = live.reduce((t, b) => t + Number(b.amount), 0)
  return (
    <button className="wa" onClick={onOpen}>
      <span className="wa-head"><b>THE ACTION</b><span>{players} player{players === 1 ? '' : 's'} · {money(total)} riding</span></span>
      {games.map((g) => [games.length > 1 && <span key={g.id} className="wa-game">{matchup(g)}</span>, ...(['spread', 'total'] as const).map((type) => {
        const s = ((type === 'spread' ? ['away', 'home'] : ['over', 'under']) as Pick[]).map((p) => {
          const on = live.filter((b) => b.game_id === g.id && b.bet_type === type && b.pick === p)
          return { label: outcomeLabel(g, `${g.id}:${type}`, p, true).replace(/ cover$/, ''), usd: on.reduce((t, b) => t + Number(b.amount), 0), mine: on.some((b) => b.player_id === me.id) }
        })
        const t = s[0].usd + s[1].usd
        if (!t) return null
        const pct = Math.round((s[0].usd / t) * 100)
        return (
          <span key={g.id + type} className="wa-line">
            <span className="wa-lbls">
              <span className={s[0].mine ? 'me' : ''}>{s[0].label}{s[0].mine && <i>YOU</i>}</span>
              <span className={s[1].mine ? 'me' : ''}>{s[1].mine && <i>YOU</i>}{s[1].label}</span>
            </span>
            <span className="wa-row" aria-label={`${s[0].label} ${pct}% of the money, ${s[1].label} ${100 - pct}%`}>
              <b>{pct}%</b><span className="wa-bar"><span style={{ width: pct + '%' }} /></span><b className="r">{100 - pct}%</b>
            </span>
          </span>
        )
      })])}
      <span className="wa-foot">See who bet what <span aria-hidden="true">›</span></span>
    </button>
  )
}
