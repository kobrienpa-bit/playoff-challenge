/* Pieces of the live Standings layout built for a 50-player pool: a bottom sheet, swipeable story
   cards, the Top 10 / Around me / All filter, and your own row pinned while it is off screen. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** A panel that slides up from the bottom. Closes on Done, a tap outside, Escape, or a swipe down. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; t: number; dy: number; v: number } | null>(null)
  // A swipe down drags the sheet with the finger once its content is scrolled to the top; far or fast enough closes it.
  const start = (e: React.TouchEvent) => {
    const el = ref.current
    if (!el || el.scrollTop > 0) { drag.current = null; return }
    drag.current = { y: e.touches[0].clientY, t: Date.now(), dy: 0, v: 0 }
  }
  const move = (e: React.TouchEvent) => {
    const d = drag.current, el = ref.current
    if (!d || !el) return
    const dy = el.scrollTop > 0 ? 0 : Math.max(0, e.touches[0].clientY - d.y), now = Date.now()
    // Speed of the latest movement, in px per ms, so a quick flick closes it too.
    d.v = (dy - d.dy) / Math.max(1, now - d.t)
    d.dy = dy
    d.t = now
    el.style.transition = 'none'
    el.style.transform = d.dy ? `translateY(${d.dy}px)` : ''
  }
  const end = () => {
    const d = drag.current, el = ref.current
    drag.current = null
    if (!d || !el) return
    const fast = d.dy > 40 && d.v > 0.5
    if (d.dy > 110 || fast) {
      el.style.transition = 'transform .15s ease-in'
      el.style.transform = 'translateY(100%)'
      setTimeout(onClose, 140)
    } else {
      el.style.transition = 'transform .15s ease-out'
      el.style.transform = ''
    }
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = '' }
  }, [onClose])
  return (
    <div className="sheet-back" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet" ref={ref} role="dialog" aria-modal="true" aria-label={title} onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={end}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head"><h2>{title}</h2><button className="link" onClick={onClose}>Done</button></div>
        {children}
      </div>
    </div>
  )
}

/** Cards in a row you swipe through, with dots under them. */
export function StoryCards({ cards, foot }: { cards: { key: string; cls?: string; body: ReactNode }[]; foot?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  // The row takes the height of the card in view, so a short card doesn't leave a gap above the dots.
  useLayoutEffect(() => {
    const t = ref.current, c = t?.children[at] as HTMLElement | undefined
    if (t && c) t.style.height = c.offsetHeight + 2 + 'px'
  })
  if (!cards.length) return null
  const go = (i: number) => {
    const el = ref.current?.children[i] as HTMLElement | undefined
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' })
  }
  return (
    <section className="story-cards" aria-label="Live storylines">
      <div className="sc-track" ref={ref} onScroll={(e) => {
        const t = e.currentTarget, w = (t.firstElementChild as HTMLElement | null)?.offsetWidth ?? 1
        setAt(Math.round(t.scrollLeft / (w + 8)))
      }}>
        {cards.map((c) => <div key={c.key} className={'sc-card ' + (c.cls ?? '')}>{c.body}</div>)}
      </div>
      {cards.length > 1 && (
        <div className="sc-dots">
          {cards.map((c, i) => <button key={c.key} aria-label={`Card ${i + 1} of ${cards.length}`} aria-current={i === at} onClick={() => go(i)} />)}
        </div>
      )}
      {foot}
    </section>
  )
}

export type Filter = 'top' | 'me' | 'all'

/** Which of the sorted player ids to show: the top 10, the nine around you, or everyone. */
export function pickIds(ids: string[], meId: string, f: Filter) {
  if (f === 'all' || ids.length <= 12) return ids
  if (f === 'top') return ids.slice(0, 10)
  const i = ids.indexOf(meId)
  if (i < 0) return ids.slice(0, 10)
  const start = Math.max(0, Math.min(i - 4, ids.length - 9))
  return ids.slice(start, start + 9)
}

export function FilterBar({ total, f, setF, children }: { total: number; f: Filter; setF: (f: Filter) => void; children?: ReactNode }) {
  return (
    <div className="lb-ctl">
      {total > 12 && (
        <div className="seg lb-filter" role="group" aria-label="Which players">
          {([['top', 'Top 10'], ['me', 'Near me'], ['all', `All ${total}`]] as [Filter, string][]).map(([k, l]) => (
            <button key={k} className={f === k ? 'on' : ''} aria-pressed={f === k} onClick={() => setF(k)}>{l}</button>
          ))}
        </div>
      )}
      {children}
    </div>
  )
}

/** Your row, pinned above the tab bar while the leaderboard is on screen but your own row isn't (or is filtered out).
    Only for big pools: with 12 or fewer players everyone fits on one screen anyway. Tap to jump to it. */
export function PinnedMe({ children, onJump, enabled }: { children: ReactNode; onJump: () => void; enabled: boolean }) {
  const [meIn, setMeIn] = useState(true)
  const [boardIn, setBoardIn] = useState(false)
  // A "You now" box or "You: … show me" line on screen already says where you are, so the bar stays away then.
  const [youIn, setYouIn] = useState(false)
  const [up, setUp] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let io: IntersectionObserver | null = null
    const seen = new Set<Element>()
    const watch = () => {
      io?.disconnect()
      seen.clear()
      io = new IntersectionObserver((es) => {
        for (const e of es) {
          const el = e.target as HTMLElement
          if (el.dataset.youLine !== undefined) {
            if (e.isIntersecting) seen.add(el); else seen.delete(el)
            setYouIn(seen.size > 0)
          } else if (el.dataset.meRow !== undefined) { setMeIn(e.isIntersecting); setUp(e.boundingClientRect.top < 0) }
          else setBoardIn(e.isIntersecting)
        }
      }, { rootMargin: '-60px 0px -120px 0px' })
      const me = document.querySelector('[data-me-row]'), board = document.querySelector('.lb-card')
      if (me) io.observe(me); else setMeIn(false)
      if (board) io.observe(board); else setBoardIn(false)
      const lines = document.querySelectorAll('[data-you-line]')
      lines.forEach((el) => io!.observe(el))
      if (!lines.length) setYouIn(false)
    }
    watch()
    const mo = new MutationObserver(watch)
    const main = document.querySelector('main')
    if (main) mo.observe(main, { childList: true, subtree: true })
    return () => { io?.disconnect(); mo.disconnect() }
  }, [enabled])
  if (!enabled || meIn || youIn || !boardIn) return null
  return (
    <button className="pin-me" onClick={onJump} aria-label="Jump to your row">
      <span className="pin-jump">{up ? '↑' : '↓'} Jump to me</span>
      {children}
    </button>
  )
}

/** Scroll your row into view, after a filter change has had a moment to render it. */
export function jumpToMe() {
  requestAnimationFrame(() => document.querySelector('[data-me-row]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}
