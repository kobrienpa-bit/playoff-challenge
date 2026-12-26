import { useEffect, useMemo, useState } from 'react'
import { errText, supabase } from './supabase'
import type { PoolData } from './data'
import type { Player } from './types'
import './names.css'

/* A player's display_name is the one name everyone sees: the moniker, or the real name if there isn't one.
   Real names sit in player_names, which the database shows only to commissioners and the player. */

export type PlayerName = { player_id: string; first_name: string | null; last_name: string | null; moniker: string | null }

export const MONIKER_MAX = 20
export const fullName = (n?: { first_name?: string | null; last_name?: string | null } | null) => [n?.first_name, n?.last_name].filter(Boolean).join(' ')

/** Moniker section on My bets, above Alerts. */
export function MonikerSettings({ me, onSaved }: { me: Player; onSaved: () => Promise<unknown> }) {
  const [mine, setMine] = useState<PlayerName | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    supabase.from('player_names').select('*').eq('player_id', me.id).maybeSingle().then(({ data }) => {
      setMine(data as PlayerName | null)
      setText((data as PlayerName | null)?.moniker ?? '')
    })
  }, [me.id])
  const real = fullName(mine)
  const next = text.trim().replace(/\s+/g, ' ')

  return (
    <section className="card moniker-set" aria-labelledby="moniker-h">
      <h3 id="moniker-h">Moniker</h3>
      <p className="muted small">Your screen name. It's the only name other players see, on Standings, in Table Talk and from Chet.</p>
      <form onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true); setMsg(null)
        const { data, error } = await supabase.rpc('set_moniker', { p_moniker: next })
        if (error) setMsg({ ok: false, text: errText(error) })
        else {
          setMine((m) => ({ player_id: me.id, first_name: m?.first_name ?? null, last_name: m?.last_name ?? null, moniker: next || null }))
          setText(next)
          setMsg({ ok: true, text: `Saved. Everyone now sees you as ${data}.` })
          await onSaved()
        }
        setBusy(false)
      }}>
        <input aria-labelledby="moniker-h" maxLength={MONIKER_MAX} value={text} autoComplete="off"
          placeholder={real || 'Pick a moniker'} onChange={(e) => { setText(e.target.value); setMsg(null) }} />
        <button className="primary" disabled={busy || next === (mine?.moniker ?? '')}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
      {msg && <p className={msg.ok ? 'small up' : 'error small'} role="status">{msg.text}</p>}
      {real && <p className="muted small">Leave it blank to go by your real name, {real}. With a moniker, only the commissioners see your real name.</p>}
    </section>
  )
}

/** For Admin: everyone's real name, and the pool data with real names added after monikers, like "Slick (Sam Jones)". */
export function useRealNames(data: PoolData) {
  const [names, setNames] = useState<Map<string, PlayerName>>(new Map())
  useEffect(() => {
    supabase.from('player_names').select('*').then(({ data }) => {
      if (data) setNames(new Map((data as PlayerName[]).map((n) => [n.player_id, n])))
    })
  }, [data.version])
  const named = useMemo<PoolData>(() => ({
    ...data,
    players: data.players.map((p) => {
      const n = names.get(p.id), real = fullName(n)
      return n?.moniker && real ? { ...p, display_name: `${p.display_name} (${real})` } : p
    }),
  }), [data, names])
  return { names, named }
}

/** Admin > Players: change one player's first name, last name and moniker. */
export function NameEditor({ player, name, onSave, onClose }: {
  player: Player; name?: PlayerName; onSave: (n: PlayerName) => Promise<boolean>; onClose: () => void
}) {
  const [first, setFirst] = useState(name?.first_name ?? '')
  const [last, setLast] = useState(name?.last_name ?? '')
  const [moniker, setMoniker] = useState(name ? name.moniker ?? '' : player.display_name)
  return (
    <form className="nm-edit" onSubmit={async (e) => {
      e.preventDefault()
      if (await onSave({ player_id: player.id, first_name: first, last_name: last, moniker })) onClose()
    }}>
      <label>First name<input autoFocus value={first} onChange={(e) => setFirst(e.target.value)} /></label>
      <label>Last name<input value={last} onChange={(e) => setLast(e.target.value)} /></label>
      <label className="wide">Moniker (optional)<input maxLength={MONIKER_MAX} value={moniker} onChange={(e) => setMoniker(e.target.value)} /></label>
      <div className="row wide"><button className="primary">Save names</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  )
}
