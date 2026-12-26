import { useState } from 'react'

/** A typed number, or null when blank. A bare "-" or "+" means a spread favorite was picked but no points typed yet. */
export const num = (s: string) => (s.trim() === '' || s === '-' || s === '+' ? null : Number(s))

/** Spread entered as "favorite by N", stored the database's way: from the home team's side (-4.5 = home favored). */
export function SpreadInput({ away, home, value, onChange }: { away: string; home: string; value: string; onChange: (v: string) => void }) {
  const n = num(value)
  const fav = value === '-' ? 'home' : value === '+' ? 'away' : n === null ? '' : n < 0 ? 'home' : n > 0 ? 'away' : 'pk'
  const by = n === null || n === 0 ? '' : String(Math.abs(n))
  // What is being typed, kept as typed: "4." has to stay "4." so the 5 can follow it.
  const [typed, setTyped] = useState(by)
  const shown = typed !== '' && (typed === '.' ? n === null : Number(typed) === Math.abs(n ?? NaN)) ? typed : by
  const set = (f: string, b: string) => {
    if (f === 'pk') return onChange('0')
    if (!f) return onChange('')
    const pts = Number(b)
    onChange(b === '' || !Number.isFinite(pts) || pts === 0 ? (f === 'home' ? '-' : '+') : String(f === 'home' ? -pts : pts))
  }
  return (
    <div className="spread-input">
      <label>Favorite
        <select value={fav} onChange={(e) => set(e.target.value, by)}>
          <option value="">No spread</option>
          <option value="away">{away || 'Away team'}</option>
          <option value="home">{home || 'Home team'}</option>
          <option value="pk">Pick'em</option>
        </select>
      </label>
      {fav && fav !== 'pk' && (
        <label>By (points)
          <input inputMode="decimal" value={shown} placeholder="4.5" onChange={(e) => {
            // Digits and one decimal point only.
            const t = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
            setTyped(t)
            set(fav, t)
          }} />
        </label>
      )}
    </div>
  )
}
