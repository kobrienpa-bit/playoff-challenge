/* Payouts: Kevin sets each place's share in Admin > Payouts, applied to the entry fees collected so far.
   The Rules page lists what each place pays; the leaderboard tags whoever holds a paid place. */
import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from 'react'
import { errText, supabase } from './supabase'
import type { PoolData } from './data'
import type { Player, Standing } from './types'
import { ask } from './confirm'
import { beatsBuster, busterOf } from './buster'
import { kickoffText, money } from './format'
import { ordinal } from './whatif'
import './payouts.css'

export type Split = { first: number; second: number; third: number; fourth: number; raffle: number }
type Key = keyof Split
const KEYS: [Key, string][] = [['first', '1st place'], ['second', '2nd place'], ['third', '3rd place'], ['fourth', '4th place'], ['raffle', 'Beat Buster raffle']]
const PLACES: Key[] = ['first', 'second', 'third', 'fourth']

/** What get_payouts returns. `sent` is there for commissioners only. */
export type Payouts = {
  split: Split | null; fee: number; paid: number; pot: number; locked: boolean; over: boolean
  /** False while the Buster challenge is switched off: no raffle, and its share goes to the paid places. */
  buster_on?: boolean
  raffle_winner: string | null; raffle_at: string | null; raffle_by_hand: boolean; sent?: string[]
}

/** Whole dollars. What rounding leaves over goes to the best paid place, so a 100% split always adds up to the pot. */
export function amounts(pot: number, s: Split): Split {
  const r = Object.fromEntries(KEYS.map(([k]) => [k, Math.floor((pot * s[k]) / 100 + 1e-9)])) as Split
  if (Math.abs(KEYS.reduce((t, [k]) => t + s[k], 0) - 100) < 0.001) {
    const top = KEYS.find(([k]) => s[k] > 0)![0]
    r[top] += pot - KEYS.reduce((t, [k]) => t + r[k], 0)
  }
  return r
}

/** The split when there's no raffle to draw (nobody beat Buster, or his challenge is off): his raffle's share goes to the paid places, by their own shares. */
export function withoutRaffle(s: Split): Split {
  const places = PLACES.reduce((t, k) => t + s[k], 0)
  if (!places) return { ...s, first: 100, raffle: 0 }
  return { first: s.first * 100 / places, second: s.second * 100 / places, third: s.third * 100 / places, fourth: s.fourth * 100 / places, raffle: 0 }
}

/** Where someone stands, in whichever leaderboard view is showing. */
export type Spot = { id: string; rank: number | null }
export type Win = { id: string; place: number; tied: boolean; amount: number }

/** Who gets what on these standings. Buster can't win, so the next player moves up. Tied players add up the places
    they cover and split that evenly. While everyone is level (before the first bet settles) nobody holds a place. */
export function winners(spots: Spot[], buster: string | undefined, a: Split): Win[] {
  const real = spots.filter((s): s is { id: string; rank: number } => s.rank != null && s.id !== buster).sort((x, y) => x.rank - y.rank)
  if (real.length > 1 && real[0].rank === real[real.length - 1].rank) return []
  const out: Win[] = []
  for (let i = 0; i < real.length && i < PLACES.length;) {
    const group = real.filter((s) => s.rank === real[i].rank)
    const sum = PLACES.slice(i, i + group.length).reduce((t, k) => t + a[k], 0)
    // Cents are rounded down, so a tie never pays out more than the places it covers.
    const each = Math.floor((sum * 100) / group.length + 1e-6) / 100
    if (each > 0) group.forEach((s) => out.push({ id: s.id, place: i + 1, tied: group.length > 1, amount: each }))
    i += group.length
  }
  return out
}

/** With the Buster challenge off, the split that counts has no raffle in it. The saved one stays as it was. */
const inForce = (p: Payouts): Payouts => (p.buster_on === false && p.split && p.split.raffle > 0 ? { ...p, split: withoutRaffle(p.split) } : p)
/** A share as people read it: 44.44444 is 44.4. */
const pct = (n: number) => Math.round(n * 10) / 10

/** The payouts everyone sees. Null while loading, or until Kevin has saved a split. */
export function usePayouts(version: number) {
  const [p, setP] = useState<Payouts | null>(null)
  useEffect(() => {
    let on = true
    // On an error keep what's showing: the tags are an extra, and the next refresh tries again.
    supabase.rpc('get_payouts').then(({ data, error }) => { if (on && !error) setP(data ? inForce(data as Payouts) : null) })
    return () => { on = false }
  }, [version])
  return p
}

// Only Buster is left out. The other bots play for the money like anyone, so a test round shows the real thing.
const enteredIn = (rows: Standing[], players: Player[]) => {
  const b = rows.find((r) => r.player_id === busterOf(players)?.id)
  return rows.filter((r) => beatsBuster(r, b))
}
/** The split that counts: at the end, a raffle nobody is in goes to the paid places. */
const liveSplit = (p: Payouts, entered: number) => (p.over && !entered && p.split!.raffle > 0 ? withoutRaffle(p.split!) : p.split!)

// ---------------------------------------------------------------------------
// Leaderboard: a gold cash tag next to each player in a paid place.

type Cash = { won: boolean; wins: Map<string, Win>; raffle: { id: string; amount: number } | null; blocked: string | null }
const CashSrc = createContext<{ payouts: Payouts | null; rows: Standing[]; players: Player[] }>({ payouts: null, rows: [], players: [] })
const CashCtx = createContext<Cash>({ won: false, wins: new Map(), raffle: null, blocked: null })

const settledSpots = (rows: Standing[]): Spot[] => rows.map((r) => ({ id: r.player_id, rank: r.disqualified || r.rank == null ? null : Number(r.rank) }))

/** Puts cash tags on the names inside, going by the settled standings. */
export function CashTags({ payouts, rows, players, children }: { payouts: Payouts | null; rows: Standing[]; players: Player[]; children: ReactNode }) {
  return <CashSrc.Provider value={{ payouts, rows, players }}><CashAt spots={settledSpots(rows)}>{children}</CashAt></CashSrc.Provider>
}

/** The same tags for a view with its own places, such as "If it ended now". */
export function CashAt({ spots, children }: { spots: Spot[]; children: ReactNode }) {
  const { payouts, rows, players } = useContext(CashSrc)
  if (!payouts?.split) return <>{children}</>
  const b = busterOf(players)?.id, a = amounts(payouts.pot, liveSplit(payouts, enteredIn(rows, players).length))
  const wins = winners(spots, b, a)
  const last = Math.max(0, ...wins.map((w) => spots.find((s) => s.id === w.id)!.rank!))
  const br = spots.find((s) => s.id === b)?.rank
  const value: Cash = {
    won: payouts.over, wins: new Map(wins.map((w) => [w.id, w])),
    raffle: payouts.raffle_winner ? { id: payouts.raffle_winner, amount: a.raffle } : null,
    blocked: b && br != null && br < last ? b : null,
  }
  return <CashCtx.Provider value={value}>{children}</CashCtx.Provider>
}

/** The tag itself. On Buster's row, while he sits in a paid place, a note on why the next player gets the money. */
export function CashTag({ id }: { id: string }) {
  const c = useContext(CashCtx), w = c.wins.get(id)
  if (id === c.blocked) return <small className="po-house">Can't win cash. Next player moves up.</small>
  return <>
    {w && <span className="po-tag">{c.won && 'WON '}{money(w.amount)} CASH</span>}
    {c.raffle?.id === id && <span className="po-tag">🎟️ WON {money(c.raffle.amount)} CASH</span>}
  </>
}

/** One line under the leaderboard saying what the tags are. */
export function CashKey() {
  const c = useContext(CashCtx)
  if (!c.wins.size) return null
  return <p className="muted small">{c.won ? 'Gold tags are the cash each player won.' : 'Gold tags are the cash each player would win if the pool ended on these standings.'} <a className="po-more" href="#/rules">See the payouts</a></p>
}

// ---------------------------------------------------------------------------
// Rules page: the pot and what each place pays.

export function PayoutRules({ data }: { data: PoolData }) {
  const p = usePayouts(data.version)
  const [rows, setRows] = useState<Standing[]>([])
  useEffect(() => { if (p?.over) supabase.rpc('get_standings').then(({ data }) => setRows((data as Standing[]) ?? [])) }, [p?.over, data.version])
  if (!p?.split) return null
  const done = p.over && rows.length > 0
  const entered = done ? enteredIn(rows, data.players).length : 0
  const s = done ? liveSplit(p, entered) : p.split, a = amounts(p.pot, s)
  const wins = done ? winners(settledSpots(rows), busterOf(data.players)?.id, a) : []
  const name = (id: string) => data.players.find((x) => x.id === id)?.display_name ?? '?'
  return (
    <div className="card rl-sec po-rules">
      <h2><span className="rl-suit red" aria-hidden="true">♥</span>{done ? 'Final payouts' : 'Payouts'}</h2>
      <div className="po-big"><small>CASH POT</small><b>{money(p.pot)}</b><span>{p.paid} paid × {money(p.fee)}. All of it gets paid out.</span></div>
      {done
        ? wins.map((w) => <Line key={w.id} pl={(w.tied ? 'T' : '') + ordinal(w.place)} who={name(w.id)} amt={w.amount} />)
        : PLACES.filter((k) => s[k] > 0).map((k) => <Line key={k} pl={ordinal(PLACES.indexOf(k) + 1)} who={`${pct(Number(s[k]))}% of the pot`} amt={a[k]} />)}
      {s.raffle > 0 && <Line pl="🎟️" who={p.raffle_winner ? name(p.raffle_winner) : 'Beat Buster raffle'}
        sub={p.raffle_winner ? `Raffle winner, 1 of ${entered} who beat Buster` : done ? `${entered} entered. The winner hasn't been drawn yet.` : `${Number(s.raffle)}% of the pot`} amt={a.raffle} />}
      <ul>
        {!p.locked && <li>The pot and the payouts go up as Kevin collects more entries.</li>}
        {p.split.raffle > 0 && <li><b className="rl-k">Beat Buster raffle</b> Finish the Super Bowl with more money than Buster, or don't bust before he does, and you're entered. One name is drawn, and that player gets the raffle money. If nobody beats him, it goes to the paid places, split by their shares.</li>}
        {p.buster_on !== false && <li><b className="rl-k">Buster</b> He's the house, so he can't win cash. If he finishes in a paid place, the next player moves up.</li>}
        <li><b className="rl-k">Ties</b> Tied players add up the money for the places they cover and split it evenly.</li>
      </ul>
    </div>
  )
}

function Line({ pl, who, sub, amt, children }: { pl: string; who: string; sub?: ReactNode; amt: number; children?: ReactNode }) {
  return <div className="po-line"><span className="po-pl">{pl}</span><span className="po-who">{who}{sub && <small>{sub}</small>}</span><b>{money(amt)}</b>{children}</div>
}

// ---------------------------------------------------------------------------
// Admin > Payouts.

type Act = (fn: () => PromiseLike<{ error: unknown }>, okText?: string) => Promise<boolean>
type Text = Record<Key, string>
const round2 = (n: number) => Math.round(n * 100) / 100
/** Two decimals at most, still adding up to 100. */
const tidy = (s: Split): Split => {
  const r = Object.fromEntries(KEYS.map(([k]) => [k, round2(s[k])])) as Split
  const top = KEYS.find(([k]) => r[k] > 0)![0]
  return { ...r, [top]: round2(r[top] + 100 - KEYS.reduce((t, [k]) => t + r[k], 0)) }
}

export function PayoutsAdmin({ data, act }: { data: PoolData; act: Act }) {
  const [p, setP] = useState<Payouts | null>(null)
  const [err, setErr] = useState('')
  const [rows, setRows] = useState<Standing[]>([])
  const [unpaidInvites, setUnpaidInvites] = useState(0)
  // Typed percentages, kept apart from the saved ones so the once-a-minute refresh doesn't wipe them.
  const [draft, setDraft] = useState<Text | null>(null)
  useEffect(() => {
    supabase.rpc('get_payouts').then(({ data, error }) => { if (error) setErr(errText(error)); else { setErr(''); setP(data as Payouts) } })
    supabase.rpc('get_standings').then(({ data }) => setRows((data as Standing[]) ?? []))
    supabase.from('invites').select('*').then(({ data }) => setUnpaidInvites(((data ?? []) as { email: string; paid?: boolean; player_id?: string | null }[])
      .filter((i) => !i.player_id && !i.paid && !i.email.endsWith('@bots.invalid')).length))
  }, [data.version])
  if (err) return <div className="card error">{err}</div>
  if (!p) return <p className="muted">Loading…</p>

  // With the Buster challenge off there's no raffle row. A raffle share saved earlier shows as already shared among the places.
  const busterOff = p.buster_on === false, keys = busterOff ? KEYS.filter(([k]) => k !== 'raffle') : KEYS
  const saved = p.split && busterOff && p.split.raffle > 0 ? tidy(withoutRaffle(p.split)) : p.split
  const txt: Text = draft ?? (Object.fromEntries(KEYS.map(([k]) => [k, saved ? String(Number(saved[k])) : ''])) as Text)
  const split = Object.fromEntries(KEYS.map(([k]) => [k, busterOff && k === 'raffle' ? 0 : Number(txt[k]) || 0])) as Split
  const total = round2(KEYS.reduce((t, [k]) => t + split[k], 0)), left = round2(100 - total)
  const ok = left === 0, changed = !saved || KEYS.some(([k]) => Number(saved[k]) !== split[k])
  const owe = data.players.filter((x) => x.bot_kind !== 'buster' && !x.paid).length + unpaidInvites
  // Unedited, show exactly what players see, before any rounding of the percentages.
  const a = amounts(p.pot, changed ? split : inForce(p).split!)

  async function save() {
    if (!(await ask({
      title: 'Show these payouts to everyone?',
      body: KEYS.filter(([k]) => a[k] > 0).map(([k, l]) => `${l} ${money(a[k])}`).join(', ') + '.',
      confirmLabel: 'Save payouts', cancelLabel: 'Not yet',
    }))) return
    if (await act(() => supabase.rpc('set_payouts', { p_first: split.first, p_second: split.second, p_third: split.third, p_fourth: split.fourth, p_raffle: split.raffle }), 'Payouts saved. Players see them on the Rules page and the leaderboard.')) setDraft(null)
  }

  return (
    <>
      <section className="card">
        <h2>Money collected</h2>
        <div className="po-big"><b>{money(p.pot)}</b><span>{p.paid} paid × {money(p.fee)}{p.locked && ' · 🔒 Locked'}</span></div>
        <p className="muted small">
          {p.locked ? 'Payouts are locked, so nothing changes while you pay people.' : <>
            {owe > 0 ? `${owe} ${owe === 1 ? 'person hasn\'t' : 'people haven\'t'} paid yet. With everyone in, the pot would be ${money(p.pot + owe * p.fee)}. ` : 'Everyone has paid. '}
            Counts the Paid boxes on the Players tab.{!busterOff && " Buster doesn't count."}</>}
        </p>
        {p.locked && !p.raffle_winner && !p.sent?.length && <button className="link po-undo" onClick={() => act(() => supabase.rpc('lock_payouts', { p_on: false }), 'Payouts are unlocked.')}>Unlock</button>}
      </section>

      {!p.locked && <section className="card">
        <h2>Payout split</h2>
        <div className="po-form">
          {keys.map(([k, l]) => (
            <Fragment key={k}>
              <label htmlFor={'po-' + k}>{k === 'raffle' && <span aria-hidden="true">🎟️ </span>}{l}</label>
              <span className="po-pct"><input id={'po-' + k} inputMode="decimal" autoComplete="off" placeholder="0" value={txt[k]}
                onChange={(e) => setDraft({ ...txt, [k]: e.target.value.replace(/[^\d.]/g, '').replace(/^(\d*\.?\d{0,2}).*$/, '$1') })} /><i aria-hidden="true">%</i></span>
              <b className={a[k] ? '' : 'zero'}>{money(a[k])}</b>
            </Fragment>
          ))}
        </div>
        <div className={'po-total ' + (ok ? 'ok' : 'off')} role="status">
          <div className="po-bar" aria-hidden="true">{KEYS.map(([k]) => <i key={k} className={k} style={{ width: `${(split[k] / Math.max(total, 100)) * 100}%` }} />)}</div>
          <span>{ok ? '✓ Adds up to 100%' : left > 0 ? `${total}%. ${left}% still to hand out.` : `${total}%. That's ${-left}% too much.`}</span>
          {ok ? <b>{money(p.pot)}</b> : total > 0 && split.first + left >= 0 &&
            <button className="po-fix" onClick={() => setDraft({ ...txt, first: String(round2(split.first + left)) })}>{left > 0 ? `Add ${left}% to 1st` : `Take ${-left}% off 1st`}</button>}
        </div>
        <button className={'po-save ' + (ok && changed ? 'primary' : 'dead')} disabled={!ok || !changed} onClick={save}>{ok && !changed ? '✓ Saved. Players see this now.' : 'Save payouts'}</button>
        <p className="muted small">Set 4th to 0% and players won't see a 4th place. Amounts are whole dollars, and any dollar left over goes to 1st. They go up by themselves as more people pay.</p>
      </section>}

      {p.over && saved && !changed && rows.length > 0 && <Finish p={inForce(p)} rows={rows} players={data.players} act={act} />}
      {!p.over && <section className="card">
        <h2>After the Super Bowl</h2>
        <p className="muted small">Once the last game is final, this is where you lock the payouts, {!busterOff && 'draw the Beat Buster raffle '}and tick off each person as you pay them.</p>
      </section>}
    </>
  )
}

/** After the Super Bowl: lock, draw the raffle, pay. */
function Finish({ p, rows, players, act }: { p: Payouts; rows: Standing[]; players: Player[]; act: Act }) {
  const entered = enteredIn(rows, players)
  const a = amounts(p.pot, liveSplit(p, entered.length))
  const wins = winners(settledSpots(rows), busterOf(players)?.id, a)
  const name = (id: string) => rows.find((r) => r.player_id === id)?.display_name ?? '?'
  const drawn = p.raffle_winner, sent = p.sent ?? []
  const raffle = a.raffle > 0, ready = p.locked && (!raffle || Boolean(drawn))
  const draw = (id?: string) => act(() => supabase.rpc('draw_raffle', id ? { p_player: id } : {}))
  const box = (key: string, who: string) => ready && (
    <label className="po-done"><input type="checkbox" aria-label={`${who} sent`} checked={sent.includes(key)} onChange={(e) => { const on = e.target.checked; act(() => supabase.rpc('mark_payout_sent', { p_key: key, p_on: on })) }} />Sent</label>
  )
  const owes = (id: string) => (players.find((x) => x.id === id)?.paid ? undefined : <span className="po-owes">Never paid the {money(p.fee)} entry</span>)
  return (
    <>
      {!p.locked && <section className="card">
        <h2>1. Lock the payouts</h2>
        <p>The Super Bowl is final. Check the winners below, then lock the {money(p.pot)} so a late payment can't change what anyone gets.</p>
        <button className="primary po-save" onClick={async () => (await ask({
          title: `Lock payouts at ${money(p.pot)}?`, body: 'The amounts stop changing. You can unlock them until you draw the raffle or pay someone.', confirmLabel: 'Lock payouts', cancelLabel: 'Not yet',
        })) && act(() => supabase.rpc('lock_payouts', { p_on: true }), 'Payouts are locked.')}>Lock payouts at {money(p.pot)}</button>
      </section>}
      {p.locked && raffle && <section className="card">
        <h2>{drawn ? 'Raffle winner' : '2. Draw the raffle'}</h2>
        {drawn
          ? <div className="po-big"><small>🎟️ BEAT BUSTER RAFFLE</small><b className="nm">{name(drawn)}</b><span>{money(a.raffle)} cash · {p.raffle_by_hand ? 'drawn by hand' : 'drawn by the app'}{p.raffle_at && `, ${kickoffText(p.raffle_at)}`}</span></div>
          : <>
            <p>{entered.length} {entered.length === 1 ? 'player' : 'players'} beat Buster. One name wins <b>{money(a.raffle)}</b>. Everyone sees the result.</p>
            <button className="primary po-save" onClick={async () => (await ask({
              title: 'Draw the raffle winner?', body: `One of ${entered.length} names is picked at random and shown to everyone.`, confirmLabel: 'Draw a name', cancelLabel: 'Not yet',
            })) && draw()}>Draw a name</button>
          </>}
        <details className="po-in"><summary>See all {entered.length} entered</summary><p>{entered.map((x) => x.display_name).join(', ')}</p></details>
        {drawn
          ? !sent.includes('raffle') && <button className="link po-undo" onClick={async () => (await ask({
            title: 'Undo the raffle?', body: `${name(drawn)} won't be the winner anymore, and you can draw again. Everyone sees the change.`, confirmLabel: 'Undo raffle', cancelLabel: 'Keep winner', danger: true,
          })) && act(() => supabase.rpc('undo_raffle'), 'The raffle is undone.')}>Undo the raffle</button>
          : <details className="po-in"><summary>Drew it out of a hat instead?</summary>
            <label className="po-hand">Record the winner <select value="" onChange={async (e) => {
              const id = e.target.value
              if (id && await ask({ title: `Record ${name(id)} as the raffle winner?`, body: 'Everyone sees the result.', confirmLabel: 'Record winner', cancelLabel: 'Not yet' })) draw(id)
            }}><option value="">Pick a name</option>{entered.map((x) => <option key={x.player_id} value={x.player_id}>{x.display_name}</option>)}</select></label>
          </details>}
      </section>}
      <section className="card">
        <h2>{ready ? `${raffle ? 3 : 2}. Pay the winners` : 'Winners'}</h2>
        {wins.map((w) => <Line key={w.id} pl={(w.tied ? 'T' : '') + ordinal(w.place)} who={name(w.id)} sub={owes(w.id)} amt={w.amount}>{box(w.id, name(w.id))}</Line>)}
        {raffle && <Line pl="🎟️" who={drawn ? name(drawn) : 'Raffle winner'} sub={drawn ? <>Beat Buster raffle{owes(drawn) && <br />}{owes(drawn)}</> : 'Not drawn yet'} amt={a.raffle}>{drawn && box('raffle', name(drawn))}</Line>}
        {!raffle && p.split!.raffle > 0 && <p className="muted small">Nobody beat Buster, so the raffle money is shared among the paid places.</p>}
        {ready && <p className="muted small">Tick Sent as you pay each person. Only commissioners see the ticks.</p>}
      </section>
    </>
  )
}
