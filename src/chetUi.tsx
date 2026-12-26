/* Chet the cashier on Standings: the window receipt between games (grand opening, window open,
   window closed), the check-in desk, the first-visit "tap me" nudge, the private member card and the busted card.
   The after-games receipt (recap.tsx) and the live strip (wire.tsx) are Chet too. */
import { beatsBuster } from './buster'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Game, Player, Standing } from './types'
import { fill, line, type Chet } from './chet'
import { matchup, money } from './format'
import './recap.css'
import './chet.css'

/** Chet's head: a lifer behind the cage. Bored half-shut eyes, one brow cocked, smug smirk with a toothpick, stubble,
   heavy jowls, red nose, slicked-back receding hair, green dealer visor. Drawn on the 120x140 portrait grid. */
const HEAD = (
  <>
    <g>
    <path d="M37 50 Q31 47 31.5 55 Q32.5 63 38 62" fill="#e6ab84" stroke="#b97f5c" strokeWidth=".8"/>
    <path d="M83 50 Q89 47 88.5 55 Q87.5 63 82 62" fill="#e6ab84" stroke="#b97f5c" strokeWidth=".8"/>
    </g>
    <path d="M38 44 Q38 20 60 19 Q82 20 82 44 L83.5 66 Q84 84 72 90 Q60 95 48 90 Q36 84 36.5 66Z" fill="#eab48f"/>
    <path d="M37 64 Q38 84 48 90 Q60 95 72 90 Q82 84 83 64 Q79 71 72 72 Q60 70 48 72 Q41 71 37 64Z" fill="#4b3a33" opacity=".22"/>
    <path d="M40 70 Q44 80 52 84 M80 70 Q76 80 68 84" stroke="#c98d68" strokeWidth=".9" fill="none" strokeLinecap="round"/>
    <path d="M38.5 40 Q38 20 60 18.5 Q82 20 81.5 40 Q80 31 74 28 Q67 31 60 30 Q53 31 46 28 Q40 31 38.5 40Z" fill="#2b2420"/>
    <path d="M38.6 40 Q38.4 33 41 29 Q42 35 41 41Z M81.4 40 Q81.6 33 79 29 Q78 35 79 41Z" fill="#9a958f"/>
    <path d="M47 27 Q55 24 66 25.5 M50 29 Q58 26.5 70 27.5" stroke="#4d423b" strokeWidth=".7" fill="none"/>
    <path d="M44 45.5 Q49 44 54.5 45.2" stroke="#2b2420" strokeWidth="2.4" fill="none" strokeLinecap="round"/>
    <path d="M65.5 43.2 Q70.5 38.6 76.5 42" stroke="#2b2420" strokeWidth="2.4" fill="none" strokeLinecap="round"/>
    <path d="M45 50.6 Q49.5 47.6 54 50.6 Q49.5 52.4 45 50.6Z" fill="#fff"/>
    <circle cx="50.3" cy="50.6" r="1.6" fill="#5a4632"/><circle cx="50.3" cy="50.6" r=".7" fill="#111"/>
    <path d="M44.6 50.6 L44.6 47 L54.4 47 L54.4 50.6 Q49.5 48.9 44.6 50.6Z" fill="#e4ab86"/>
    <path d="M44.6 50.6 Q49.5 48.9 54.4 50.6" stroke="#2b2420" strokeWidth="1" fill="none" strokeLinecap="round"/>
    <path d="M66 49.8 Q70.5 46.2 75 49.8 Q70.5 51.8 66 49.8Z" fill="#fff"/>
    <circle cx="71.3" cy="49.8" r="1.6" fill="#5a4632"/><circle cx="71.3" cy="49.8" r=".7" fill="#111"/>
    <path d="M65.6 49.8 L65.6 46.6 L75.4 46.6 L75.4 49.8 Q70.5 47.4 65.6 49.8Z" fill="#e4ab86"/>
    <path d="M65.6 49.8 Q70.5 47.4 75.4 49.8" stroke="#2b2420" strokeWidth="1" fill="none" strokeLinecap="round"/>
    <path d="M45.5 53.6 Q49.5 55.6 53.8 53.4 M66.2 52.8 Q70.5 55 74.8 52.6" stroke="#c98d68" strokeWidth=".8" fill="none" strokeLinecap="round"/>
    <path d="M58.6 51 Q58.2 57 55.6 60.2 Q54.6 65.6 60.5 65.8 Q66.4 65.6 65.4 60.2 Q62.8 57 62.4 51" fill="#e8a383" stroke="#c98d68" strokeWidth=".7"/>
    <ellipse cx="60.5" cy="62.6" rx="4.2" ry="2.8" fill="#d9776a" opacity=".55"/>
    <path d="M57.4 64.8 Q58.2 65.6 59 65 M62 65 Q62.8 65.6 63.6 64.8" stroke="#a05a48" strokeWidth=".7" fill="none" strokeLinecap="round"/>
    <path d="M51 75.6 Q57 76.8 63 75.2 Q69 73.6 72.6 69" stroke="#7a3328" strokeWidth="1.7" fill="none" strokeLinecap="round"/>
    <path d="M72.6 69 Q74.4 68.6 74.8 66.8" stroke="#c98d68" strokeWidth=".9" fill="none" strokeLinecap="round"/>
    <path d="M65.5 74.6 L79.5 78" stroke="#d8b26a" strokeWidth="1.3" strokeLinecap="round"/>
    <g transform="translate(0 -5)"><ellipse cx="60" cy="42.5" rx="21" ry="3.2" fill="#2b2420" opacity=".18"/>
    <path d="M38.2 35.5 Q60 29 81.8 35.5 L81.8 39.5 Q60 33.5 38.2 39.5Z" fill="#17a456"/>
    <path d="M33 39 Q60 26.5 87 39 Q74 45.5 60 45 Q46 45.5 33 39Z" fill="#1fcf6c" opacity=".9"/>
    <path d="M33 39 Q46 45.5 60 45 Q74 45.5 87 39" stroke="#0e7a3c" strokeWidth="1" fill="none"/>
    <path d="M38 38.6 Q60 30 82 38.6" stroke="#8dffbe" strokeWidth=".6" fill="none" opacity=".6"/></g>
  </>
)

/** Chet's head alone (cards, signatures). */
export function ChetFace({ size = 32 }: { size?: number }) {
  return <svg className="chet-face" width={size} height={size} viewBox="28 12 64 84" aria-hidden="true">{HEAD}</svg>
}

/** Chet's full portrait behind the cage (visor, vest, bow tie, name tag), cropped to head and shoulders. Used on the Standings slips. */
export function ChetPortrait({ size = 44 }: { size?: number }) {
  return (
    <svg className="chet-face chet-portrait" width={size} height={Math.round(size * 1.15)} viewBox="12 10 96 110" aria-hidden="true"
      style={{ borderRadius: 8, boxShadow: '0 0 0 1px rgba(255,196,61,.45), 0 2px 6px rgba(0,0,0,.5)' }}>
      <defs><radialGradient id="chetFelt" cx=".5" cy=".4" r=".7"><stop offset="0" stopColor="#1f5a37" /><stop offset="1" stopColor="#0d2016" /></radialGradient></defs>
      <rect width="120" height="140" fill="#14301f"/>
      <rect x="0" y="0" width="120" height="140" fill="url(#chetFelt)"/>
      <rect x="8.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="23.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="38.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="53.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="68.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="83.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="98.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/><rect x="113.8" y="0" width="2.4" height="140" fill="#c9a23a" opacity=".35"/>
      <path d="M50.5 86 L50 99 L70 99 L69.5 86" fill="#d99a74"/>
      <path d="M14 140 Q14 108 34 101 L48 96 Q60 102 72 96 L86 101 Q106 108 106 140Z" fill="#f4f1ea"/>
      <path d="M14 140 Q14 108 34 101 L46 97 L54 140Z M106 140 Q106 108 86 101 L74 97 L66 140Z" fill="#1d1d22"/>
      <path d="M54 140 L48 97 M66 140 L72 97" stroke="#000" strokeWidth=".6" opacity=".4"/>
      <circle cx="60" cy="116" r="1" fill="#bbb"/><circle cx="60" cy="126" r="1" fill="#bbb"/>
      <path d="M47 97 L55 106 L60 100 L65 106 L73 97 L70 96 L60 100.5 L50 96Z" fill="#f4f1ea" stroke="#cfcac0" strokeWidth=".5"/>
      <g transform="rotate(-10 60 104)"><path d="M60 104 L50.5 99.6 Q49 104 50.5 108.6Z M60 104 L69.5 99.6 Q71 104 69.5 108.6Z" fill="#c8202f"/><rect x="57.6" y="102" width="4.8" height="4.2" rx="1" fill="#a3121f"/></g><rect x="76" y="111" width="11" height="6" rx="1" fill="#fff" stroke="#888" strokeWidth=".4"/>
      <text x="81.5" y="115.6" fontSize="3.6" fontFamily="Arial Black,Arial" textAnchor="middle" fill="#1d1d22">CHET</text>
      {HEAD}
    </svg>
  )
}

const TAPPED = 'chetTapped'
/** Until a player taps Chet once on this phone, the slip feeds out of the slot and back in, with a hint. Pauses after 30 seconds. */
export function useNudge(): [boolean, () => void] {
  const [tapped, setTapped] = useState(() => { try { return localStorage.getItem(TAPPED) === '1' } catch { return true } })
  const [tired, setTired] = useState(false)
  useEffect(() => {
    if (tapped) return
    const t = setTimeout(() => setTired(true), 30_000)
    return () => clearTimeout(t)
  }, [tapped])
  const done = () => { if (!tapped) { try { localStorage.setItem(TAPPED, '1') } catch { /* private mode */ } setTapped(true) } }
  return [!tapped && !tired, done]
}

/** The cage, the slot and a slip of paper: folded shows the tip, tapping prints the rest out and back in. */
export function ChetSlip({ sub, badge, peek, children, label = 'CHET THE CASHIER', ariaLabel, onOpen }: {
  sub: string; badge?: ReactNode; peek: string; children: ReactNode; label?: string; ariaLabel: string; onOpen?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [nudging, tapped] = useNudge()
  const paper = useRef<HTMLDivElement>(null)
  const [paperH, setPaperH] = useState(0)
  useEffect(() => {
    const el = paper.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setPaperH(el.offsetHeight))
    setPaperH(el.offsetHeight)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const toggle = () => { setOpen((o) => !o); tapped(); if (!open) onOpen?.() }
  return (
    <section className={'card rc chet' + (open ? ' open' : '') + (nudging && !open ? ' nudge' : '')} aria-label={ariaLabel}>
      <button className="rc-slot" aria-expanded={open} onClick={toggle}>
        <ChetPortrait />
        <span className="chet-ids"><span className="rc-lbl">{label}</span><span className="rc-sub">{sub}</span></span>
        {badge}
        <span className="chev" aria-hidden="true" />
      </button>
      <div className="rc-mouth" aria-hidden="true" />
      <div className="chet-peekwrap">
        <button className="rc-peek" onClick={toggle} tabIndex={-1} aria-hidden="true">** {peek.toUpperCase()} **</button>
      </div>
      {nudging && !open && <button className="chet-hint" onClick={toggle}><span aria-hidden="true">↑</span> TAP THE SLIP TO OPEN CHET</button>}
      <div className="rc-clip" style={{ height: open ? paperH || 'auto' : 0 }}>
        <div className="rc-paper" ref={paper}>{children}</div>
      </div>
    </section>
  )
}

const Ln = ({ a, b }: { a: ReactNode; b: ReactNode }) => <div className="rc-ln"><span>{a}</span><span>{b}</span></div>

function untilText(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m >= 48 * 60) return `${Math.round(m / 1440)} DAYS`
  if (m >= 60) return `${Math.floor(m / 60)}H ${m % 60}M`
  return `${m} MIN`
}

/** Between games, when there is no fresh payout receipt: Chet's window receipt. */
export function ChetDesk({ chet, games, rows, players, me, now, due }: {
  chet: Chet; games: Game[]; rows: Standing[]; players: Player[]; me: Player; now: number; due: number
}) {
  if (!chet.on) return null
  const open = games.filter((g) => g.status === 'open' && (g.spread != null || g.total != null) && new Date(g.kickoff).getTime() > now)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff))
  const anyFinal = games.some((g) => g.status === 'final')
  const next = open[0]
  const stage = next ? 'open' : anyFinal ? 'closed' : 'grand'
  const heat = chet.heat
  // Newest members first, with Chet's greeting for each.
  const newest = [...players].filter((p) => p.bot_kind !== 'buster').sort((a, b) => (chet.joined.get(b.id) ?? '').localeCompare(chet.joined.get(a.id) ?? '')).slice(0, 5)
  const recent = newest.filter((p) => now - new Date(chet.joined.get(p.id) ?? 0).getTime() < 7 * 86_400_000)
  const desk = stage === 'grand' ? newest : recent
  const greet = (p: Player) => chet.greetings.get(p.id) ?? fill(line('welcome', heat, p.id), p.display_name)
  const lock = next ? untilText(new Date(next.kickoff).getTime() - now) : ''
  const sub = stage === 'grand' ? 'NOW OPEN · GRAND OPENING' : stage === 'open' ? `WINDOW OPEN · LOCKS IN ${lock}` : 'WINDOW CLOSED · NEXT LINES SOON'
  const peek = stage === 'open' ? `Window open. ${matchup(next!)} locks in ${lock}` : line('idle', heat, stage)
  const badge = stage === 'open' ? <span className="chet-badge gold">{lock}</span> : stage === 'grand' ? <span className="rc-new">NEW</span> : null
  return (
    <ChetSlip sub={sub} badge={badge} peek={peek} ariaLabel="Chet the cashier">
      <div className="rc-h">KOB'S PLAYOFF CHALLENGE<br />{stage === 'grand' ? 'WINDOW 1 · GRAND OPENING' : stage === 'open' ? 'THE WINDOW IS OPEN' : 'THE WINDOW IS CLOSED'}</div>
      {stage === 'grand' && <>
        <div className="rc-title">NAME'S CHET.</div>
        <p className="chet-p">I run the window. I hold your $200, I count your losses, and I don't do refunds, sympathy, or "can you just change my bet real quick."</p>
        <div className="rc-rule" />
        <Ln a={<b>BANKROLL</b>} b={<b>$200.00</b>} />
        <p className="chet-s">Spend it wisely. You won't, but I believe in you. Slightly.</p>
        <Ln a={<b>ROUND MINIMUMS</b>} b={<b>REQ.</b>} />
        <p className="chet-s">Skip one and I take it anyway. It's in the fine print. I am the fine print.</p>
        <Ln a={<b>BOTH SIDES OF A GAME</b>} b={<b>DENIED</b>} />
        <p className="chet-s">Pick a side like an adult.</p>
        <Ln a={<b>YOUR BETS</b>} b={<b>SEALED</b>} />
        <p className="chet-s">Nobody sees 'em till kickoff. I see 'em. I'm not telling. I'm a professional.</p>
        <div className="rc-rule" />
        <Ln a="PLAYERS AT THE WINDOW" b={rows.filter((r) => !r.disqualified).length} />
        <Ln a="LINES POSTED" b="0" />
      </>}
      {stage === 'open' && <>
        <div className="rc-title">WINDOW'S OPEN</div>
        <p className="chet-p">{line('open', heat, next!.id + '')}</p>
        <div className="rc-rule" />
        {open.slice(0, 6).map((g) => <Ln key={g.id} a={matchup(g)} b={new Date(g.kickoff).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })} />)}
        <div className="rc-rule" />
        <Ln a="NEXT LOCK" b={lock} />
        <Ln a="BETS PLACED" b="SEALED" />
        <p className="chet-s">Chet knows. Chet ain't saying.</p>
        {due > 0 && <p className="chet-you">FOR YOU ONLY: {line('nag', chet.mine, me.id)} ({money(due)} to go.)</p>}
      </>}
      {stage === 'closed' && <>
        <div className="rc-title">BETWEEN ROUNDS</div>
        <p className="chet-p">{line('idle', heat, 'closed')}</p>
      </>}
      {(() => {
        const bp = players.find((p) => p.bot_kind === 'buster')
        const b = bp && rows.find((r) => r.player_id === bp.id)
        if (!b) return null
        const n = rows.filter((r) => beatsBuster(r, b)).length
        return <>
          <div className="rc-rule" />
          <div className="chet-desk-h">THE HOUSE MAN</div>
          <Ln a={<b>BUSTER</b>} b={<b>{money(Number(b.bankroll))}</b>} />
          <Ln a="PLAYERS BEATING HIM" b={n} />
          <p className="chet-s">{line('buster', heat, 'buster')}</p>
        </>
      })()}
      {desk.length > 0 && <>
        <div className="rc-rule" />
        <div className="chet-desk-h">CHECK-IN DESK</div>
        {desk.map((p) => (
          <div key={p.id} className="chet-in">
            <b><span className="rc-t green">{p.id === me.id ? 'YOU' : 'MEMBER'}</span>{p.display_name}</b>
            <span>{greet(p)}</span>
          </div>
        ))}
      </>}
      <div className="chet-scrawl">{stage === 'grand' ? 'Lines drop soon. Stretch.' : stage === 'open' ? 'Bet early. Regret at your leisure.' : 'Rest up. -- Chet'}{stage !== 'closed' && ' -- Chet'}</div>
      <div className="rc-bye">{stage === 'grand' ? 'NO BETS PLACED · NO EXCUSES ACCEPTED' : 'THANK YOU, COME AGAIN'}</div>
    </ChetSlip>
  )
}

/** Shown once to each player, privately: a gold players club card, with Chet's greeting under it. */
export function MemberCard({ chet, me, players }: { chet: Chet; me: Player; players: Player[] }) {
  const key = 'chetCard:' + me.id
  const [gone, setGone] = useState(() => {
    try {
      // Opening the app with ?card=1 in the address brings the card back on this device.
      if (new URLSearchParams(window.location.search).get('card') === '1') localStorage.removeItem(key)
      return localStorage.getItem(key) === '1'
    } catch { return true }
  })
  if (!chet.on || gone) return null
  const n = [...players].sort((a, b) => (chet.joined.get(a.id) ?? '').localeCompare(chet.joined.get(b.id) ?? '')).findIndex((p) => p.id === me.id) + 1
  const greeting = chet.greetings.get(me.id) ?? fill(line('welcome', chet.mine, me.id), me.display_name)
  // Reading the rules retires the card for good on this device, and opens the Rules tab.
  const close = () => { try { localStorage.setItem(key, '1') } catch { /* private mode */ } setGone(true); window.location.hash = '#/rules' }
  return (
    <section className="card chet-card" aria-label="Your players club card from Chet">
      <div className="pc-card" role="img" aria-label={`KOB's Players Club gold card. Member ${n} ${me.display_name}, credit limit $200.`}>
        <div className="pc-row">
          <div><div className="pc-club">KOB&apos;S PLAYERS CLUB</div><div className="pc-lbl">PLAYOFF CHALLENGE · EST. 2026</div></div>
          <svg className="pc-logo" viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" strokeWidth="3" />
            <g fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" transform="translate(4.5 4) scale(.86)">
              <path d="M24 36C14 30 10 18 14 8C16 18 20 24 26 28Z" />
              <path d="M22 34C22 26 30 24 36 26L40 18C40 14 44 12 47 13C50 14 51 17 50 20L47 24C49 30 48 38 42 43C36 48 26 47 23 42Z" />
            </g>
          </svg>
        </div>
        <div className="pc-row pc-mid"><div className="pc-chip" /><span className="pc-tier">GOLD MEMBER</span></div>
        <div className="pc-num">{String(Math.max(n, 1)).padStart(4, '0')} · 0200 · 2026</div>
        <div className="pc-bot">
          <div><div className="pc-lbl">MEMBER</div><div className="pc-name">{me.display_name.toUpperCase()}</div></div>
          <div className="pc-r"><div className="pc-lbl">CREDIT LIMIT</div><div className="pc-name">$200.00</div></div>
        </div>
      </div>
      <p className="chet-quote">"{greeting}"<span className="pc-sig"><ChetFace size={26} /> -- Chet</span></p>
      <button className="primary chet-take" onClick={close}>REVIEW THE RULES</button>
    </section>
  )
}

/** Private: you're out of money. */
export function BustedCard({ chet, me }: { chet: Chet; me: Player }) {
  if (!chet.on) return null
  return (
    <section className="card chet-bust" aria-label="Chet: you're busted">
      <div className="chet-card-top"><ChetFace size={40} /><b>YOU'RE OUT</b></div>
      <p className="chet-quote">{line('busted', chet.mine, me.id)}</p>
    </section>
  )
}
