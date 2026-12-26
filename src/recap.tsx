/* Standings, between games: the "cashier's receipt" recap of the last games that settled.
   Folded it is a cage window with a slip of paper sticking out; tapping it prints the whole receipt out of
   the slot, and tapping again sucks it back in. Claude writes the stories on the server (live-summary,
   mode "recap"); until that arrives, or if it can't, a plain built-in version shows instead. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import type { Bet, Game, Standing } from './types'
import { fallbackRecap, lastSettle, recapFacts, type RBet, type RecapItem } from './recapFacts'
import './recap.css'
import { line, type Chet } from './chet'
import { ChetPortrait, useNudge } from './chetUi'

type Recap = { title: string; items: RecapItem[]; open?: string; note?: string }
const COLOR: Record<string, string> = {
  BUSTED: 'red', WHALE: 'gold', 'BAD BEAT': 'pink', 'HOT HAND': 'green', 'ICE COLD': 'blue',
  CLIMBER: 'green', FALLER: 'blue', 'ALL IN': 'red', LEADER: 'gold', CASHED: 'gold',
}
const SEEN = 'recapSeen'
const money = (n: number) => '$' + Math.round(n).toLocaleString()

/** Claude's version for this settle, or null while waiting / when it isn't available. */
function useAiRecap(key: string): Recap | null {
  const [got, setGot] = useState<{ key: string; r: Recap } | null>(null)
  useEffect(() => {
    if (!key) return
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async (tries: number) => {
      try {
        const res = await supabase.functions?.invoke('live-summary', { body: { mode: 'recap' } })
        const data = res?.data as { recap: Recap | null; reason?: string } | null | undefined
        if (stop) return
        if (data?.recap?.items?.length) setGot({ key, r: data.recap })
        else if (data?.reason === 'writing' && tries > 0) timer = setTimeout(() => ask(tries - 1), 12_000)
      } catch { /* keep the built-in version */ }
    }
    ask(3)
    return () => { stop = true; clearTimeout(timer) }
  }, [key])
  return got && got.key === key ? got.r : null
}

export function Recap({ games, rows, myBets, now, chet, fallback = null }: { games: Game[]; rows: Standing[]; myBets: Bet[]; now: number; chet: Chet; fallback?: ReactNode }) {
  const finals = games.filter((g) => g.status === 'final').map((g) => g.id).sort((a, b) => a - b)
  // Bets on finished games are visible to everyone. Fetch again whenever a game finishes or bankrolls move.
  const fetchKey = finals.join(',') + '|' + rows.map((r) => r.bankroll).join(',') + '|' + myBets.length
  const [bets, setBets] = useState<{ key: string; list: RBet[] } | null>(null)
  useEffect(() => {
    if (!finals.length) return
    let stop = false
    supabase.from('bets').select('id,player_id,game_id,bet_type,pick,amount,line,result,net,all_in').in('game_id', finals)
      .then(({ data }) => { if (!stop) setBets({ key: fetchKey, list: (data as RBet[]) ?? [] }) })
    return () => { stop = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey])

  const built = useMemo(() => {
    if (!bets) return null
    const batch = lastSettle(games, bets.list, now)
    if (!batch.length) return null
    const facts = recapFacts(rows.map((r) => ({ ...r, bankroll: Number(r.bankroll) })), batch, bets.list)
    return { batch, facts, key: batch.map((g) => g.id).join(',') + ':' + JSON.stringify(facts).length + ':' + facts.totals.paid_out }
  }, [bets, games, rows, now])

  const ai = useAiRecap(built?.key ?? '')
  const [open, setOpen] = useState(false)
  const [nudging, tapped] = useNudge()
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(SEEN) } catch { return null } })
  // The paper's full height, so the slot can feed it out (and pull it back in) by exactly that much.
  const paper = useRef<HTMLDivElement>(null)
  const [paperH, setPaperH] = useState(0)
  useEffect(() => {
    const el = paper.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setPaperH(el.offsetHeight))
    setPaperH(el.offsetHeight)
    ro.observe(el)
    return () => ro.disconnect()
  }, [built?.key])
  if (!built) return <>{fallback}</>
  const { batch, facts } = built
  const r: Recap = ai ?? fallbackRecap(facts)
  if (!r.items.length) return <>{fallback}</>
  const isNew = seen !== built.key
  const toggle = () => {
    setOpen((o) => !o)
    tapped()
    if (isNew) { try { localStorage.setItem(SEEN, built.key) } catch { /* private mode */ } setSeen(built.key) }
  }
  const last = new Date(batch[batch.length - 1].kickoff)
  const day = last.toLocaleDateString(undefined, { weekday: 'long' }).toUpperCase()
  const t = facts.totals
  return (
    <section className={'card rc' + (chet.on ? ' chet' : '') + (open ? ' open' : '') + (chet.on && nudging && !open ? ' nudge' : '')} aria-label="Recap of the last games">
      <button className="rc-slot" aria-expanded={open} onClick={toggle}>
        {chet.on && <ChetPortrait />}
        <span className="chet-ids"><span className="rc-lbl">{chet.on ? 'CHET THE CASHIER' : 'CASHIER'}</span>
        <span className="rc-sub">{day}'S GAMES · {r.items.length} {r.items.length === 1 ? 'story' : 'stories'}</span></span>
        {isNew && <span className="rc-new">NEW</span>}
        <span className="chev" aria-hidden="true" />
      </button>
      <div className="rc-mouth" aria-hidden="true" />
      <div className="chet-peekwrap"><button className="rc-peek" onClick={toggle} tabIndex={-1} aria-hidden="true">** {r.title.toUpperCase()} **</button></div>
      {chet.on && nudging && !open && <button className="chet-hint" onClick={toggle}><span aria-hidden="true">↑</span> TAP THE SLIP TO OPEN CHET</button>}
      <div className="rc-clip" style={{ height: open ? paperH || 'auto' : 0 }}>
          <div className="rc-paper" ref={paper}>
            <div className="rc-h">KOB'S PLAYOFF CHALLENGE<br />{chet.on ? "CHET'S " : ''}PAYOUT RECEIPT · {day}</div>
            {chet.on && <p className="chet-p">"{r.open || line('open_receipt', chet.heat, built.key)}"</p>}
            <div className="rc-title">{r.title}</div>
            <div className="rc-games">
              {batch.map((g) => (
                <div className="rc-ln dim" key={g.id}><span>{g.away_team} @ {g.home_team}</span><span>{g.away_score}-{g.home_score}</span></div>
              ))}
            </div>
            <div className="rc-items">
              {r.items.map((it, i) => (
                <div className="rc-item" key={i}>
                  <b><span className={'rc-t ' + (COLOR[it.tag] ?? 'gold')}>{it.tag}</span>{it.head}</b>
                  <span>{it.text}</span>
                </div>
              ))}
            </div>
            <div className="rc-rule" />
            <div className="rc-ln"><span>BETS SETTLED</span><span>{t.bets_settled}</span></div>
            <div className="rc-ln"><span>PAID OUT</span><span>{money(t.paid_out)}</span></div>
            <div className="rc-ln"><span>LOST TO THE HOUSE</span><span>{money(t.lost_to_the_house)}</span></div>
            {chet.on && <div className="rc-ln rc-tips"><span>TIPS FOR CHET</span><span>$0. TYPICAL.</span></div>}
            {chet.on && <div className="chet-scrawl">{(r.note || line('note', chet.heat, built.key)).replace(/\s*-+\s*Chet\.?$/i, '')} -- Chet</div>}
            <div className="rc-bye">THANK YOU, COME AGAIN{chet.on ? '. YOU WILL.' : ''}</div>
          </div>
      </div>
    </section>
  )
}
