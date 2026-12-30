/* Table Talk: the pool's chat board. Everyone posts; Chet the cashier answers @Chet and chimes in now and then
   (the chet-chat edge function writes his lines). Commissioners can delete messages and mute players.
   The rules live in the database (post_chat, delete_chat, set_chat_mute); this is only the screen. */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { errText, supabase } from './supabase'
import { ask } from './confirm'
import { RealName } from './names'
import { ChetFace } from './chetUi'
import type { Game, Player } from './types'
import './chat.css'

export type ChatMsg = {
  id: number
  kind: 'player' | 'chet' | 'system'
  player_id: string | null
  body: string
  reply_to: number | null
  game_id: number | null
  mentions: string[]
  calls_chet: boolean
  chet_state: string | null
  created_at: string
  deleted_at: string | null
  welcome_for?: string | null
}
type Reaction = { message_id: number; player_id: string; emoji: string }
export type ChatSettings = { on: boolean; chet: 'off' | 'called' | 'sometimes' | 'chatty'; chetOn: boolean; buster: 'off' | 'called' | 'sometimes' }
type Muted = Player & { chat_muted_until?: string | null }
/** A mute still running ('infinity' = until a commissioner unmutes). */
export const mutedNow = (v?: string | null) => Boolean(v) && (v === 'infinity' || new Date(v!).getTime() > Date.now())

export const EMOJI = ['👍', '😂', '🔥', '💀', '🎯', '🤡']
const PAGE = 150
const seenKey = (me: string) => 'chatSeen:' + me

/** Everything the chat needs, kept live for the whole app so the button can show a count of new messages. */
export function useChat(meId: string, version: number) {
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [reacts, setReacts] = useState<Reaction[]>([])
  const [settings, setSettings] = useState<ChatSettings>({ on: true, chet: 'sometimes', chetOn: true, buster: 'sometimes' })
  const [seen, setSeenState] = useState(() => { try { return Number(localStorage.getItem(seenKey(meId)) || 0) } catch { return 0 } })
  const [loaded, setLoaded] = useState(false)

  const loadSettings = useCallback(async () => {
    const { data } = await supabase.from('pool_settings').select('*').limit(1)
    const s = (data?.[0] ?? {}) as { chat_on?: boolean; chat_chet?: ChatSettings['chet']; chet_on?: boolean; chat_buster?: ChatSettings['buster'] }
    setSettings({ on: s.chat_on !== false, chet: s.chat_chet ?? 'sometimes', chetOn: s.chet_on !== false, buster: s.chat_buster ?? 'sometimes' })
  }, [])

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('chat_messages').select('*').order('id', { ascending: false }).limit(PAGE)
    if (error || !data) return
    const list = (data as ChatMsg[]).reverse()
    setMsgs(list)
    if (list.length) {
      const { data: r } = await supabase.from('chat_reactions').select('message_id,player_id,emoji').gte('message_id', list[0].id)
      setReacts((r ?? []) as Reaction[])
    }
    setLoaded(true)
  }, [])

  useEffect(() => { loadSettings() }, [loadSettings, version])
  useEffect(() => { load() }, [load, version])

  // Live: new messages, deletions, reactions. A slow poll covers a dropped connection.
  useEffect(() => {
    const sb = supabase as unknown as { channel?: (n: string) => any; removeChannel?: (c: any) => void } // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!sb.channel) return
    const ch = sb.channel('table-talk')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p: { new: ChatMsg }) => {
        setMsgs((m) => (m.some((x) => x.id === p.new.id) ? m : [...m, p.new].slice(-PAGE * 2)))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages' }, (p: { new: ChatMsg }) => {
        setMsgs((m) => m.map((x) => (x.id === p.new.id ? p.new : x)))
        if (p.new.deleted_at) setReacts((r) => r.filter((x) => x.message_id !== p.new.id))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_reactions' }, (p: { eventType: string; new: Reaction; old: Reaction }) => {
        if (p.eventType === 'INSERT') setReacts((r) => (r.some((x) => same(x, p.new)) ? r : [...r, p.new]))
        if (p.eventType === 'DELETE') setReacts((r) => r.filter((x) => !same(x, p.old)))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pool_settings' }, () => loadSettings())
      .subscribe()
    const t = setInterval(load, 45_000)
    return () => { clearInterval(t); sb.removeChannel?.(ch) }
  }, [load, loadSettings])

  const setSeen = useCallback((id: number) => {
    setSeenState((s) => {
      if (id <= s) return s
      try { localStorage.setItem(seenKey(meId), String(id)) } catch { /* private mode */ }
      return id
    })
  }, [meId])

  const live = msgs.filter((m) => !m.deleted_at)
  const unread = loaded ? live.filter((m) => m.id > seen && m.player_id !== meId && m.kind !== 'system').length : 0
  const latest = [...live].reverse().find((m) => m.kind !== 'system')
  return { msgs, reacts, setReacts, settings, setSettings, unread, latest, seen, setSeen, reload: load }
}
export type ChatState = ReturnType<typeof useChat>
const same = (a: Reaction, b: Reaction) => a.message_id === b.message_id && a.player_id === b.player_id && a.emoji === b.emoji

/* ---------- small pieces ---------- */

const COLORS = ['#7a5cff', '#e0503a', '#e0a020', '#3aa6e0', '#c03a8a', '#2bb673', '#ff7a45', '#9b4dca', '#4fc3c7', '#d4c03a']
const colorOf = (id: string) => COLORS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]

function Avatar({ p }: { p?: Player }) {
  if (!p) return <span className="tt-av" style={{ background: '#3a4350' }}>?</span>
  return <span className="tt-av" style={{ background: colorOf(p.id) }} aria-hidden="true">{p.display_name.trim().charAt(0).toUpperCase()}</span>
}

/** Buster, the house bot: an actual shark in a pinstripe suit (Ty's pick, option C). Head-and-shoulders crop. */
const SHARK = (pin: string) => `
<defs><pattern id="${pin}" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#1b2130"/><rect width=".6" height="5" fill="#4f5a74"/></pattern>
<pattern id="${pin}b" width="12" height="140" patternUnits="userSpaceOnUse"><rect width="12" height="140" fill="#0e1a24"/><rect x="5" width="1.4" height="140" fill="#1c3142"/></pattern></defs>
<rect x="0" y="0" width="120" height="140" fill="url(#${pin}b)"/>
<rect x="52" y="76" width="16" height="22" fill="#7f98ab"/>
<path d="M12 140 Q15 104 42 95 L60 103 L78 95 Q105 104 108 140Z" fill="url(#${pin})"/>
<path d="M47 93 L60 118 L73 93 Q66 90.5 60 90.5 Q54 90.5 47 93Z" fill="#eef0f4"/>
<path d="M57.2 99 L62.8 99 L64.2 103 L62 126 L60 129.5 L58 126 L55.8 103Z" fill="#d6a83a"/>
<path d="M42 95 L53 127 L57.5 108 L48.5 96.5Z" fill="#1b2130" stroke="#000" stroke-opacity=".35" stroke-width=".8"/>
<path d="M78 95 L67 127 L62.5 108 L71.5 96.5Z" fill="#1b2130" stroke="#000" stroke-opacity=".35" stroke-width=".8"/>
<circle cx="83" cy="107" r="3.4" fill="#d1263a"/>
<path d="M55 30 L66 6 Q70 18 72 32Z" fill="#6c8597"/>
<path d="M66 6 Q70 18 72 32 L69 32 Q68 20 66 6Z" fill="#000" opacity=".15"/>
<path d="M36 52 Q36 26 60 25 Q84 26 84 52 L84 64 Q84 82 70 87 Q60 90 50 87 Q36 82 36 64Z" fill="#7f98ab"/>
<path d="M38 64 Q42 80 52 85 Q60 88 68 85 Q78 80 82 64 Q72 70 60 70 Q48 70 38 64Z" fill="#e7edf1"/>
<path d="M40 69 Q47 76 60 76.5 Q73 76 80 69 Q74 80 60 81 Q46 80 40 69Z" fill="#1a1216"/>
<path d="M42 70.5 l2.4 3.4 l1.6-3 l2 3.6 l1.8-3.3 l2 3.6 l1.8-3.4 l2 3.7 l1.8-3.6 l2 3.6 l1.8-3.6 l2 3.6 l1.8-3.4 l2 3.4 l1.8-3.3 l2 3.2 l1.6-3.4 l2 2.6" fill="#fff" stroke="#fff" stroke-width=".4" stroke-linejoin="round"/>
<path d="M45 78.2 l2-2.4 l2 2.6 l2-2.8 l2 3 l2-3 l2 3 l2-3 l2 3 l2-3 l2 3 l2-2.8 l2 2.6 l2-2.4" fill="#fff" stroke="#fff" stroke-width=".4" stroke-linejoin="round"/>
<circle cx="47" cy="52" r="3.2" fill="#07090c"/><circle cx="73" cy="52" r="3.2" fill="#07090c"/>
<circle cx="46" cy="51" r=".9" fill="#fff" opacity=".8"/><circle cx="72" cy="51" r=".9" fill="#fff" opacity=".8"/>
<path d="M42 47 L51.5 48.4 M78 47 L68.5 48.4" stroke="#4d6577" stroke-width="2" stroke-linecap="round"/>
<path d="M56.5 60 Q57.5 61.5 58.4 60.4 M61.6 60.4 Q62.5 61.5 63.5 60" stroke="#4d6577" stroke-width="1" fill="none" stroke-linecap="round"/>
<path d="M84 62 q-3 2 -2 5 M84 66 q-3 2 -2 5 M36 62 q3 2 2 5 M36 66 q3 2 2 5" stroke="#4d6577" stroke-width="1" fill="none" stroke-linecap="round"/>`

export function BusterFace({ size = 30 }: { size?: number }) {
  const pin = 'ttSh' + useId().replace(/[^a-zA-Z0-9]/g, '')
  return (
    <svg className="tt-bf" width={size} height={size} viewBox="21 4 78 78" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: SHARK(pin) }} />
  )
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const dayLabel = (iso: string) => {
  const d = new Date(iso), today = new Date()
  const y = new Date(); y.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'TODAY'
  if (d.toDateString() === y.toDateString()) return 'YESTERDAY'
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase()
}

/** Message text with @Chet and @Names lit up. */
function Body({ text, names }: { text: string; names: string[] }) {
  const all = ['Chet', ...names].sort((a, b) => b.length - a.length)
  const parts: React.ReactNode[] = []
  let i = 0, k = 0
  const low = text.toLowerCase()
  while (i < text.length) {
    const at = low.indexOf('@', i)
    if (at < 0) { parts.push(text.slice(i)); break }
    const hit = all.find((n) => low.startsWith('@' + n.toLowerCase(), at))
    if (!hit) { parts.push(text.slice(i, at + 1)); i = at + 1; continue }
    parts.push(text.slice(i, at))
    parts.push(<span key={k++} className="tt-at">{text.slice(at, at + hit.length + 1)}</span>)
    i = at + hit.length + 1
  }
  return <>{parts}</>
}

type Item =
  | { t: 'day'; key: string; label: string }
  | { t: 'kick'; key: string; label: string }
  | { t: 'sys'; key: string; label: string }
  | { t: 'msg'; key: string; m: ChatMsg }

/** Messages plus day breaks and "kickoff, bets unsealed" lines, in time order. */
function buildItems(msgs: ChatMsg[], games: Game[], admin: boolean): Item[] {
  const shown = msgs.filter((m) => !m.deleted_at || admin)
  if (!shown.length) return []
  const first = new Date(shown[0].created_at).getTime(), now = Date.now()
  const kicks = games
    .filter((g) => g.status !== 'draft')
    .map((g) => ({ at: new Date(g.kickoff).getTime(), g }))
    .filter((k) => k.at >= first && k.at <= now)
  const ev: { at: number; item: Item }[] = [
    ...shown.map((m) => ({ at: new Date(m.created_at).getTime(), item: m.kind === 'system' ? { t: 'sys', key: 's' + m.id, label: m.body } as Item : { t: 'msg', key: 'm' + m.id, m } as Item })),
    ...kicks.map((k) => ({ at: k.at, item: { t: 'kick', key: 'k' + k.g.id, label: `KICKOFF · ${k.g.away_team} @ ${k.g.home_team} · bets unsealed` } as Item })),
  ].sort((a, b) => a.at - b.at)
  const out: Item[] = []
  let day = ''
  for (const e of ev) {
    const d = new Date(e.at).toDateString()
    if (d !== day) { day = d; out.push({ t: 'day', key: 'd' + d, label: dayLabel(new Date(e.at).toISOString()) }) }
    out.push(e.item)
  }
  return out
}

/* ---------- the floating button ---------- */

// The chat button can be dragged anywhere on the screen (Ty, 2026-12-17: it was covering buttons).
// It snaps to the nearest side, and each device remembers where it was left.
type FabPos = { side: 'l' | 'r'; y: number } // y = top of the button as a share of the screen height
const FAB = 56
const FAB_KEY = 'chatFabPos'
function readFabPos(): FabPos | null {
  try {
    const v = JSON.parse(localStorage.getItem(FAB_KEY) || 'null')
    return v && (v.side === 'l' || v.side === 'r') && typeof v.y === 'number' ? v : null
  } catch { return null }
}
// Keep the button below the header and above the bottom tab bar.
function fabTop(y: number) {
  const bar = (document.querySelector('nav.tabbar') as HTMLElement | null)
  const barTop = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : window.innerHeight
  return Math.round(Math.min(Math.max(y * window.innerHeight, 64), barTop - FAB - 10))
}

export function ChatFab({ chat, onOpen, showPeek, players }: { chat: ChatState; onOpen: () => void; showPeek: boolean; players: Player[] }) {
  const [pos, setPos] = useState<FabPos | null>(readFabPos)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const [hint, setHint] = useState(() => { try { return !localStorage.getItem('chatFabHint') } catch { return false } })
  const start = useRef<{ px: number; py: number; ox: number; oy: number; moved: boolean } | null>(null)
  const justDragged = useRef(false)
  const [, redraw] = useState(0)
  useEffect(() => {
    const f = () => redraw((n) => n + 1)
    window.addEventListener('resize', f)
    return () => window.removeEventListener('resize', f)
  }, [])
  useEffect(() => {
    if (!hint) return
    const t = setTimeout(() => doneHint(), 7000)
    return () => clearTimeout(t)
  }, [hint]) // eslint-disable-line react-hooks/exhaustive-deps
  function doneHint() { setHint(false); try { localStorage.setItem('chatFabHint', '1') } catch { /* private mode */ } }

  if (!chat.settings.on) return null
  const n = chat.unread
  const peek = showPeek && n > 0 ? chat.latest : undefined
  const who = peek?.kind === 'chet' ? 'Chet' : players.find((p) => p.id === peek?.player_id)?.display_name

  function down(e: React.PointerEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    start.current = { px: e.clientX, py: e.clientY, ox: r.left, oy: r.top, moved: false }
    // Capture right away so a quick flick that leaves the button still drags it.
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* old browsers */ }
  }
  function move(e: React.PointerEvent<HTMLButtonElement>) {
    const s = start.current
    if (!s) return
    const dx = e.clientX - s.px, dy = e.clientY - s.py
    if (!s.moved && Math.hypot(dx, dy) < 8) return
    if (!s.moved) { s.moved = true; if (hint) doneHint() }
    setDrag({
      x: Math.min(Math.max(s.ox + dx, 4), window.innerWidth - FAB - 4),
      y: Math.min(Math.max(s.oy + dy, 4), window.innerHeight - FAB - 4),
    })
  }
  function up() {
    const s = start.current
    start.current = null
    if (!s?.moved || !drag) { setDrag(null); return }
    const next: FabPos = { side: drag.x + FAB / 2 < window.innerWidth / 2 ? 'l' : 'r', y: drag.y / window.innerHeight }
    next.y = fabTop(next.y) / window.innerHeight
    setPos(next)
    setDrag(null)
    justDragged.current = true
    setTimeout(() => { justDragged.current = false }, 80)
    try { localStorage.setItem(FAB_KEY, JSON.stringify(next)) } catch { /* private mode */ }
  }
  function click() {
    if (justDragged.current) { justDragged.current = false; return }
    if (hint) doneHint()
    onOpen()
  }

  const style: React.CSSProperties | undefined = drag
    ? { left: drag.x, top: drag.y, right: 'auto', bottom: 'auto', transition: 'none' }
    : pos ? { top: fabTop(pos.y), bottom: 'auto' } : undefined
  const side = drag ? '' : pos?.side === 'l' ? ' left' : ''
  return (
    <>
      {peek && (
        <button className={'tt-peek' + (pos ? ' free' : '')} onClick={onOpen} aria-label="Open Table Talk">
          {peek.kind === 'chet' ? <ChetFace size={24} /> : players.find((p) => p.id === peek.player_id)?.bot_kind === 'buster' ? <BusterFace size={24} /> : <Avatar p={players.find((p) => p.id === peek.player_id)} />}
          <span><b>{who}</b> {peek.body}</span>
        </button>
      )}
      <button className={'tt-fab' + side + (drag ? ' dragging' : '')} style={style}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClick={click}
        aria-label={(n ? `Table Talk, ${n} new` : 'Table Talk') + '. Drag to move.'}>
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" /></svg>
        {n > 0 && <span className="tt-badge">{n > 99 ? '99+' : n}</span>}
        {hint && !drag && <span className={'tt-fab-hint' + side}>Hold &amp; drag me anywhere</span>}
      </button>
    </>
  )
}

/* ---------- the chat screen ---------- */

export function TableTalk({ chat, me, players, games }: { chat: ChatState; me: Player; players: Player[]; games: Game[] }) {
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])
  const humans = players.filter((p) => !p.is_bot)
  const buster = players.find((p) => p.bot_kind === 'buster')
  const busterOn = Boolean(buster) && chat.settings.buster !== 'off'
  const names = [...humans.map((p) => p.display_name), ...(buster ? [buster.display_name] : [])]
  const admin = me.is_admin
  const items = useMemo(() => buildItems(chat.msgs, games, admin), [chat.msgs, games, admin])
  const msgById = useMemo(() => new Map(chat.msgs.map((m) => [m.id, m])), [chat.msgs])
  const [sheet, setSheet] = useState<ChatMsg | null>(null)
  const [reply, setReply] = useState<ChatMsg | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  const lastId = chat.msgs.length ? chat.msgs[chat.msgs.length - 1].id : 0
  const myMute = (byId.get(me.id) as Muted | undefined)?.chat_muted_until
  const muted = mutedNow(myMute)

  // Reading the screen marks everything seen.
  useEffect(() => { if (lastId) chat.setSeen(lastId) }, [lastId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Open at the newest message; follow new ones while you're at the bottom.
  const first = useRef(true)
  useLayoutEffect(() => {
    if (!items.length) return
    if (first.current || atBottom) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: first.current ? 'auto' : 'smooth' })
    first.current = false
  }, [items.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => setAtBottom(window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120)
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])

  const reactsFor = (id: number) => {
    const m = new Map<string, { n: number; mine: boolean }>()
    for (const r of chat.reacts) if (r.message_id === id) {
      const x = m.get(r.emoji) ?? { n: 0, mine: false }
      x.n++; if (r.player_id === me.id) x.mine = true
      m.set(r.emoji, x)
    }
    return [...m]
  }
  const toggleReact = async (id: number, emoji: string) => {
    const mine = chat.reacts.some((r) => r.message_id === id && r.player_id === me.id && r.emoji === emoji)
    const row = { message_id: id, player_id: me.id, emoji }
    chat.setReacts((r) => (mine ? r.filter((x) => !same(x, row)) : [...r, row]))
    const { error } = mine
      ? await supabase.from('chat_reactions').delete().match(row)
      : await supabase.from('chat_reactions').insert(row)
    if (error) chat.setReacts((r) => (mine ? [...r, row] : r.filter((x) => !same(x, row))))
  }

  const chetSub = !chat.settings.chetOn || chat.settings.chet === 'off' ? "Chet's off the floor"
    : chat.settings.chet === 'called' ? 'Chet answers @Chet' : 'Chet is in'

  return (
    <section className="tt">
      <div className="tt-head">
        <h2>TABLE TALK</h2>
        <span>{humans.length} players · {chetSub}</span>
      </div>
      {!chat.settings.on && <div className="card tt-closed">Table Talk is closed right now. {admin ? 'Turn it back on in Admin > Players.' : 'A commissioner turned it off.'}</div>}
      <div className="tt-feed">
        {!items.length && <p className="muted tt-empty">Nothing yet. Say something, or call out <span className="tt-at">@Chet</span>.</p>}
        {items.map((it, idx) => {
          if (it.t !== 'msg') return <div key={it.key} className={'tt-div ' + it.t}><span>{it.label}</span></div>
          const m = it.m
          const p = m.player_id ? byId.get(m.player_id) : undefined
          const mine = m.player_id === me.id
          // Skip the quote when the message answered sits right above.
          const prev = items[idx - 1]
          const parent = m.reply_to && !(prev?.t === 'msg' && prev.m.id === m.reply_to) ? msgById.get(m.reply_to) : undefined
          const rx = reactsFor(m.id)
          const isChet = m.kind === 'chet'
          const isBuster = Boolean(buster) && m.player_id === buster?.id
          return (
            <div key={it.key} className={'tt-m' + (mine ? ' mine' : '') + (isChet ? ' chet' : '') + (isBuster ? ' buster' : '') + (m.deleted_at ? ' gone' : '')}>
              {!mine && (isChet ? <span className="tt-av chet"><ChetFace size={30} /></span> : isBuster ? <span className="tt-av bst"><BusterFace size={30} /></span> : <Avatar p={p} />)}
              <div className="tt-b" role="button" tabIndex={0} onClick={() => !m.deleted_at && setSheet(m)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !m.deleted_at) setSheet(m) }}>
                <div className="tt-who">
                  {!mine && (isChet ? <><b>CHET</b><em>{m.welcome_for ? 'WELCOME TO THE POOL' : 'THE CASHIER'}</em></> : isBuster ? <><b>BUSTER</b><em>THE HOUSE</em></> : <b>{p?.display_name ?? 'Someone'}</b>)}
                  <span>{time(m.created_at)}</span>
                </div>
                {parent && (
                  <div className="tt-quote">
                    <b>{parent.kind === 'chet' ? 'Chet' : byId.get(parent.player_id ?? '')?.display_name ?? ''}</b> {parent.deleted_at ? 'message removed' : parent.body.slice(0, 90)}
                  </div>
                )}
                <div className="tt-tx">{m.deleted_at ? <i>Removed{admin ? ' (only commissioners see this line)' : ''}</i> : <Body text={m.body} names={names} />}</div>
                {rx.length > 0 && (
                  <div className="tt-rx">
                    {rx.map(([e, x]) => (
                      <button key={e} className={x.mine ? 'on' : ''} onClick={(ev) => { ev.stopPropagation(); toggleReact(m.id, e) }} aria-label={`${e} ${x.n}`}>{e} {x.n}</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {!atBottom && items.length > 0 && (
        <button className="tt-jump" onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })}>Newest ↓</button>
      )}
      {chat.settings.on && (muted
        ? <div className="tt-compose muted-note">A commissioner muted you {myMute && myMute !== 'infinity' ? 'until ' + new Date(myMute).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'for now'}. You can still read along.</div>
        : <Composer players={humans.filter((p) => p.id !== me.id)} buster={busterOn ? buster : undefined} reply={reply} replyName={reply ? (reply.kind === 'chet' ? 'Chet' : byId.get(reply.player_id ?? '')?.display_name ?? '') : ''}
            onCancelReply={() => setReply(null)} onSent={() => { setReply(null); chat.reload() }} chetOn={chat.settings.chetOn && chat.settings.chet !== 'off'} />)}
      {sheet && (
        <MsgSheet m={sheet} me={me} author={sheet.player_id ? byId.get(sheet.player_id) as Muted | undefined : undefined}
          onClose={() => setSheet(null)}
          onReact={(e) => { toggleReact(sheet.id, e); setSheet(null) }}
          onReply={() => { setReply(sheet); setSheet(null); setTimeout(() => document.getElementById('tt-input')?.focus(), 50) }}
          onChanged={() => { setSheet(null); chat.reload() }} />
      )}
    </section>
  )
}

/* ---------- typing a message ---------- */

function Composer({ players, buster, reply, replyName, onCancelReply, onSent, chetOn }: {
  players: Player[]; buster?: Player; reply: ChatMsg | null; replyName: string; onCancelReply: () => void; onSent: () => void; chetOn: boolean
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)

  // "@" suggestions for the word being typed.
  const before = text.slice(0, caret)
  const tok = /(^|\s)@([^@\n]{0,20})$/.exec(before)
  const q = tok ? tok[2].toLowerCase() : null
  const sugg = q === null ? [] : [
    ...(chetOn && 'chet'.startsWith(q.trim()) ? [{ id: 'chet', name: 'Chet' }] : []),
    ...(buster && buster.display_name.toLowerCase().startsWith(q.trim()) ? [{ id: 'buster', name: buster.display_name }] : []),
    ...players.filter((p) => p.display_name.toLowerCase().startsWith(q.trimStart())).map((p) => ({ id: p.id, name: p.display_name })),
  ].slice(0, 5)

  const insert = (name: string) => {
    const start = before.length - (tok ? tok[2].length + 1 : 0)
    const next = text.slice(0, start) + '@' + name + ' ' + text.slice(caret)
    setText(next)
    setCaret(start + name.length + 2)
    setTimeout(() => { const el = box.current; if (el) { el.focus(); const pos = start + name.length + 2; el.setSelectionRange(pos, pos) } }, 0)
  }

  useLayoutEffect(() => {
    const el = box.current
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 120) + 'px' }
  }, [text])

  async function send() {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('post_chat', { p_body: body, p_reply_to: reply?.id ?? null })
    setBusy(false)
    if (error) { setErr(errText(error)); return }
    setText('')
    setCaret(0)
    onSent()
    setTimeout(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }), 80)
  }

  return (
    <div className="tt-compose">
      {sugg.length > 0 && (
        <div className="tt-sugg" role="listbox" aria-label="Call someone out">
          {sugg.map((s) => (
            <button key={s.id} role="option" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(s.name)}>
              {s.id === 'chet' ? <ChetFace size={22} /> : s.id === 'buster' ? <BusterFace size={22} /> : <span className="tt-av sm" style={{ background: colorOf(s.id) }}>{s.name.charAt(0).toUpperCase()}</span>}
              <b>@{s.name}</b>{s.id === 'chet' && <span>the cashier</span>}{s.id === 'buster' && <span>the house</span>}
            </button>
          ))}
        </div>
      )}
      {reply && (
        <div className="tt-replying">Replying to <b>{replyName}</b><button onClick={onCancelReply} aria-label="Cancel reply">✕</button></div>
      )}
      {err && <p className="error small tt-err">{err}</p>}
      <div className="tt-row">
        <textarea id="tt-input" ref={box} rows={1} maxLength={500} value={text} placeholder={chetOn ? 'Say something… type @ to call someone out' : 'Say something…'}
          onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length) }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send() }
            if (e.key === 'Tab' && sugg.length) { e.preventDefault(); insert(sugg[0].name) }
          }} aria-label="Message" />
        <button className="primary" disabled={busy || !text.trim()} onClick={send}>{busy ? '…' : 'SEND'}</button>
      </div>
    </div>
  )
}

/* ---------- press a message ---------- */

const MUTES: [string, () => string][] = [
  ['1 hour', () => new Date(Date.now() + 3600_000).toISOString()],
  ['Until tomorrow morning', () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.toISOString() }],
  ['Until I unmute', () => 'infinity'],
]

function MsgSheet({ m, me, author, onClose, onReact, onReply, onChanged }: {
  m: ChatMsg; me: Player; author?: Muted; onClose: () => void; onReact: (e: string) => void; onReply: () => void; onChanged: () => void
}) {
  const [step, setStep] = useState<'main' | 'mute'>('main')
  const [err, setErr] = useState('')
  const mine = m.player_id === me.id
  const canDelete = me.is_admin || (mine && m.kind === 'player')
  const canMute = me.is_admin && m.kind === 'player' && !mine && author && !author.is_bot
  const isMuted = mutedNow(author?.chat_muted_until)
  const who = m.kind === 'chet' ? 'Chet' : author?.display_name ?? 'Someone'

  async function run(fn: () => PromiseLike<{ error: unknown }>) {
    const { error } = await fn()
    if (error) setErr(errText(error)); else onChanged()
  }
  return (
    <div className="tt-scrim" onClick={onClose}>
      <div className="tt-sheet" role="dialog" aria-modal="true" aria-label={`Message from ${who}`} onClick={(e) => e.stopPropagation()}>
        <div className="tt-grab" />
        <div className="tt-sh-t">{who} · {time(m.created_at)}</div>
        {m.kind === 'player' && !mine && author && <RealName id={author.id} />}
        {step === 'main' ? (
          <>
            <div className="tt-emoji">{EMOJI.map((e) => <button key={e} onClick={() => onReact(e)} aria-label={`React ${e}`}>{e}</button>)}</div>
            <button onClick={onReply}>Reply</button>
            {canDelete && (
              <button className="warn" onClick={async () => {
                if (await ask({ title: mine ? 'Delete your message?' : `Delete ${who}'s message?`, body: 'It disappears for everyone.', confirmLabel: 'Delete message', cancelLabel: 'Keep it', danger: true }))
                  run(() => supabase.rpc('delete_chat', { p_id: m.id }))
              }}>Delete message</button>
            )}
            {canMute && (isMuted
              ? <button onClick={() => run(() => supabase.rpc('set_chat_mute', { p_player: author!.id, p_until: null }))}>Unmute {who}</button>
              : <button className="warn" onClick={() => setStep('mute')}>Mute {who} in chat…</button>)}
          </>
        ) : (
          <>
            <p className="muted small">{who} can still read Table Talk, but can't post.</p>
            {MUTES.map(([label, until]) => (
              <button key={label} className="warn" onClick={() => run(() => supabase.rpc('set_chat_mute', { p_player: author!.id, p_until: until() }))}>Mute for {label.toLowerCase().startsWith('until') ? label.toLowerCase() : label}</button>
            ))}
            <button onClick={() => setStep('main')}>Back</button>
          </>
        )}
        {err && <p className="error small">{err}</p>}
        <button className="tt-cancel" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}

/* ---------- Admin > Players ---------- */

const CHET_LEVELS: [ChatSettings['chet'], string][] = [['off', 'Off'], ['called', 'Only when called'], ['sometimes', 'Sometimes'], ['chatty', 'Chatty']]
const BUSTER_LEVELS: [ChatSettings['buster'], string][] = [['off', 'Off'], ['called', 'Only when called'], ['sometimes', 'Sometimes']]

/** The Buster challenge on or off. Off hides him everywhere and drops the raffle; the database does the hiding. */
function BusterSwitch({ version, act }: { version: number; act: (fn: () => PromiseLike<{ error: unknown }>, okText?: string) => Promise<boolean> }) {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    supabase.from('pool_settings').select('*').limit(1).then(({ data }) => { if (data?.[0]) setOn((data[0] as { buster_on?: boolean }).buster_on !== false) })
  }, [version])
  if (on === null) return null
  return (
    <>
      <h3 className="tt-h3">Buster challenge</h3>
      <label className="check">
        <input type="checkbox" checked={on} onChange={async (e) => {
          const v = e.target.checked
          if (!v && !(await ask({
            title: 'Turn off the Buster challenge?',
            body: "Buster disappears from the leaderboard and Table Talk, and stops betting. There's no Beat Buster raffle, so its share of the pot goes to the paid places. You can turn it back on until the pool is over.",
            confirmLabel: 'Turn it off', cancelLabel: 'Keep Buster',
          }))) return
          // Back on with no raffle money set: beating him would pay nothing, so say so first.
          if (v) {
            const { data } = await supabase.rpc('get_payouts')
            const split = (data as { split?: { raffle: number } | null } | null)?.split
            if (split && !Number(split.raffle) && !(await ask({
              title: 'Turn the Buster challenge back on?',
              body: 'The Beat Buster raffle is set to 0% of the pot, so beating Buster pays nothing yet. After you turn it on, give the raffle a share in Admin > Payouts.',
              confirmLabel: 'Turn it on', cancelLabel: 'Not yet',
            }))) return
          }
          if (await act(() => supabase.from('pool_settings').update({ buster_on: v }).eq('id', true), v ? 'The Buster challenge is on.' : 'The Buster challenge is off. Players no longer see Buster or the raffle.')) setOn(v)
        }} />{' '}Buster challenge is on
      </label>
      <p className="muted small">Off: nobody sees Buster, his bets or the raffle, and Chet stops talking about him. The raffle's share of the pot goes to the paid places. Buster keeps his bankroll and makes no bets while he's off.</p>
    </>
  )
}

export function TableTalkAdmin({ players, version, act }: {
  players: Player[]; version: number; act: (fn: () => PromiseLike<{ error: unknown }>, okText?: string) => Promise<boolean>
}) {
  const [s, setS] = useState<ChatSettings>({ on: true, chet: 'sometimes', chetOn: true, buster: 'sometimes' })
  const [removed, setRemoved] = useState<{ message_id: number; body: string; removed_at: string; author: string }[] | null>(null)
  const [notes, setNotes] = useState<{ id: number; player_id: string; note: string }[]>([])
  const [who, setWho] = useState('')
  const [note, setNote] = useState('')
  const humans = players.filter((p) => !p.is_bot)
  const name = (id: string | null) => players.find((p) => p.id === id)?.display_name ?? 'Chet'
  const muted = (players as Muted[]).filter((p) => mutedNow(p.chat_muted_until))

  const loadNotes = useCallback(() => {
    supabase.from('chet_notes').select('id,player_id,note').order('id').then(({ data }) => setNotes((data ?? []) as typeof notes))
  }, [])
  useEffect(() => {
    supabase.from('pool_settings').select('*').limit(1).then(({ data }) => {
      const x = (data?.[0] ?? {}) as { chat_on?: boolean; chat_chet?: ChatSettings['chet']; chet_on?: boolean; chat_buster?: ChatSettings['buster'] }
      setS({ on: x.chat_on !== false, chet: x.chat_chet ?? 'sometimes', chetOn: x.chet_on !== false, buster: x.chat_buster ?? 'sometimes' })
    })
    loadNotes()
  }, [version, loadNotes])

  async function showRemoved() {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString()
    const { data } = await supabase.from('chat_removed').select('message_id,body,removed_at').gte('removed_at', since).order('removed_at', { ascending: false }).limit(50)
    const ids = (data ?? []).map((r) => r.message_id)
    const { data: ms } = ids.length ? await supabase.from('chat_messages').select('id,player_id,kind').in('id', ids) : { data: [] }
    const by = new Map((ms ?? []).map((m) => [m.id, m]))
    setRemoved((data ?? []).map((r) => {
      const m = by.get(r.message_id)
      return { ...r, author: m?.kind === 'system' ? 'Game line' : name(m?.player_id ?? null) }
    }))
  }
  const fmt = (iso: string) => iso === 'infinity' || new Date(iso).getFullYear() > 9000 ? 'until unmuted' : 'until ' + new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })

  return (
    <section className="card tt-admin">
      <h2>Table Talk</h2>
      <label className="check">
        <input type="checkbox" checked={s.on} onChange={async (e) => {
          const v = e.target.checked
          if (await act(() => supabase.from('pool_settings').update({ chat_on: v }).eq('id', true), v ? 'Table Talk is open.' : 'Table Talk is closed. Nobody can post, and the chat button is hidden.')) setS({ ...s, on: v })
        }} />{' '}Chat board is open
      </label>
      <h3 className="tt-h3">Chet in the chat</h3>
      <div className="seg" role="radiogroup" aria-label="Chet in the chat">
        {CHET_LEVELS.map(([k, l]) => (
          <button key={k} role="radio" aria-checked={s.chet === k} className={s.chet === k ? 'on' : ''} onClick={async () => {
            if (s.chet !== k && await act(() => supabase.from('pool_settings').update({ chat_chet: k }).eq('id', true), `Chet in the chat: ${l}.`)) setS({ ...s, chet: k })
          }}>{l}</button>
        ))}
      </div>
      <p className="muted small">
        Only when called: he answers @Chet and replies to him. Sometimes: also chimes in after finals and now and then (about once every 20 minutes at most). Chatty: more often.
        {!s.chetOn && ' Chet is switched off in the Chet the cashier card, so he stays quiet in the chat too.'} He uses the heat dial and the Chet column in the Players table.
      </p>

      <BusterSwitch version={version} act={act} />
      {players.some((p) => p.bot_kind === 'buster') && (
        <>
          <h3 className="tt-h3">Buster in the chat</h3>
          <div className="seg" role="radiogroup" aria-label="Buster in the chat">
            {BUSTER_LEVELS.map(([k, l]) => (
              <button key={k} role="radio" aria-checked={s.buster === k} className={s.buster === k ? 'on' : ''} onClick={async () => {
                if (s.buster !== k && await act(() => supabase.from('pool_settings').update({ chat_buster: k }).eq('id', true), `Buster in the chat: ${l}.`)) setS({ ...s, buster: k })
              }}>{l}</button>
            ))}
          </div>
          <p className="muted small">Buster is the house bot: a quiet, cold high roller. Only when called: he answers @Buster and replies to him. Sometimes: he also drops a line now and then, mostly after games he had money on. He never says what he'll bet before kickoff.</p>
        </>
      )}

      <h3 className="tt-h3">Roast notes for Chet</h3>
      <p className="muted small">Things Chet can use to rib a player in Table Talk, like where they live or what they love. Only commissioners see these. Keep it light: hobbies, hometowns, teams, running jokes.</p>
      <div className="tt-note-add">
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Player">
          <option value="">Player…</option>
          {humans.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
        </select>
        <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lives in North Carolina and won't shut up about golf" aria-label="What Chet can use" />
        <button className="primary" disabled={!who || !note.trim()} onClick={async () => {
          if (await act(() => supabase.from('chet_notes').insert({ player_id: who, note: note.trim() }), `Chet has new material on ${name(who)}.`)) { setNote(''); loadNotes() }
        }}>Add note</button>
      </div>
      {notes.length > 0 && (
        <ul className="tt-notes">
          {notes.map((n) => (
            <li key={n.id}><b>{name(n.player_id)}</b><span>{n.note}</span>
              <button className="linkish" onClick={async () => {
                if (await act(() => supabase.from('chet_notes').delete().eq('id', n.id), 'Note removed.')) loadNotes()
              }}>remove</button>
            </li>
          ))}
        </ul>
      )}

      <h3 className="tt-h3">Muted</h3>
      {muted.length ? (
        <ul className="tt-notes">
          {muted.map((p) => (
            <li key={p.id}><b>{p.display_name}</b><span>{fmt(p.chat_muted_until!)}</span>
              <button className="linkish" onClick={() => act(() => supabase.rpc('set_chat_mute', { p_player: p.id, p_until: null }), `${p.display_name} can post again.`)}>unmute</button>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">Nobody. To mute someone, press their message in Table Talk.</p>}

      <h3 className="tt-h3">Removed messages</h3>
      {removed === null
        ? <button onClick={showRemoved}>Show the last 7 days</button>
        : removed.length === 0 ? <p className="muted small">None in the last 7 days.</p>
        : (
          <ul className="tt-notes">
            {removed.map((r) => <li key={r.message_id}><b>{r.author}</b><span>{r.body || '(empty)'}</span><em>{new Date(r.removed_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</em></li>)}
          </ul>
        )}

      <h3 className="tt-h3">Clear the board</h3>
      <button className="danger-btn tt-clear" onClick={async () => {
        if (await ask({ title: 'Clear Table Talk?', body: 'Every message disappears for everyone. Commissioners can still see them under Removed messages for 7 days.', confirmLabel: 'Clear the board', cancelLabel: 'Keep them', danger: true }))
          act(() => supabase.rpc('clear_chat'), 'Table Talk is cleared.')
      }}>Clear every message…</button>
    </section>
  )
}
