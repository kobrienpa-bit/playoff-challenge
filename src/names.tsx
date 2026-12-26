import { useEffect, useMemo, useState } from 'react'
import { errText, supabase } from './supabase'
import type { PoolData } from './data'
import type { Player } from './types'
import './names.css'

/* A player's display_name is the one name everyone sees: the moniker, or first name and last initial without one.
   Real names sit in player_names, which only commissioners and the player can read. Other players get one name
   at a time, by tapping someone (real_name). Chet, Buster, recaps and alerts use the moniker only. */

export type PlayerName = { player_id: string; first_name: string | null; last_name: string | null; moniker: string | null }

export const MONIKER_MAX = 20
export const fullName = (n?: { first_name?: string | null; last_name?: string | null } | null) => [n?.first_name, n?.last_name].filter(Boolean).join(' ')
/** What a player without a moniker goes by. The database adds letters when two players would look the same. */
export const shortName = (n?: { first_name?: string | null; last_name?: string | null } | null) => [n?.first_name, n?.first_name ? n?.last_name?.charAt(0) : n?.last_name].filter(Boolean).join(' ')

// Names already looked up, so opening the same player again shows it at once.
const seenNames = new Map<string, string | null>()

/** A player's full real name, looked up when you tap the player. Shows nothing when there's none on file. */
export function RealName({ id }: { id: string }) {
  const [real, setReal] = useState(seenNames.get(id) ?? null)
  useEffect(() => {
    let on = true
    supabase.rpc('real_name', { p_player: id }).then(({ data, error }) => {
      if (error) return
      seenNames.set(id, data as string | null)
      if (on) setReal(data as string | null)
    })
    return () => { on = false }
  }, [id])
  return real ? <span className="real-name">Real name: <b>{real}</b></span> : null
}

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
      <p className="muted small">Your screen name. It's the name everyone sees on Standings and in Table Talk, and the one Chet uses.</p>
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
          placeholder={shortName(mine) || 'Pick a moniker'} onChange={(e) => { setText(e.target.value); setMsg(null) }} />
        <button className="primary" disabled={busy || next === (mine?.moniker ?? '')}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
      {msg && <p className={msg.ok ? 'small up' : 'error small'} role="status">{msg.text}</p>}
      {real && <p className="muted small">Leave it blank to go by {shortName(mine)}. Either way, other players can see your real name, {real}, by tapping you on Standings or in Table Talk.</p>}
    </section>
  )
}

/** For Admin: everyone's real name, and the pool data with full names: "Slick (Sam Jones)", or "Sam Jones" without a moniker. */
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
      return real ? { ...p, display_name: n?.moniker ? `${n.moniker} (${real})` : real } : p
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
