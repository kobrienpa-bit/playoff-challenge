import { useEffect, useState } from 'react'
import './kickoff.css'

/** The usual NFL kickoff times, shown as buttons. */
const TIMES: [string, string][] = [
  ['13:00', '1:00 PM'], ['16:30', '4:30 PM'], ['16:35', '4:35 PM'], ['20:00', '8:00 PM'], ['20:15', '8:15 PM'], ['20:20', '8:20 PM'],
]
const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeText = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}` }
const dayText = (day: string) => new Date(day + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/**
 * Kickoff picker drawn in the app (no phone pop-up lists): a month calendar, the usual kickoff
 * times as buttons, and an hour / minute / AM-PM tap grid for any other time.
 * Value is a datetime-local string "YYYY-MM-DDTHH:MM" in the commissioner's time zone, or ''.
 */
export function KickoffPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [vDay, vTime] = value ? value.split('T') : ['', '']
  const [day, setDay] = useState(vDay)
  const [time, setTime] = useState(vTime)
  useEffect(() => { setDay(vDay); setTime(vTime) }, [vDay, vTime])
  const base = day ? new Date(day + 'T00:00') : new Date()
  const [month, setMonth] = useState(new Date(base.getFullYear(), base.getMonth(), 1))
  const usual = TIMES.some(([t]) => t === time)
  const [other, setOther] = useState(false)

  const pick = (d: string, t: string) => { setDay(d); setTime(t); if (d && t) onChange(`${d}T${t}`) }

  const today = new Date(); today.setHours(0, 0, 0, 0)
  const first = month.getDay()
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells: (Date | null)[] = [...Array(first).fill(null), ...Array.from({ length: count }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))]
  const canBack = month > new Date(today.getFullYear(), today.getMonth(), 1) || (day !== '' && month > new Date(base.getFullYear(), base.getMonth(), 1))
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))

  return (
    <div className="kp">
      <div className="kp-label">Kickoff day</div>
      <div className="kp-head">
        <button type="button" onClick={() => shift(-1)} disabled={!canBack} aria-label="Previous month">‹</button>
        <b>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
        <button type="button" onClick={() => shift(1)} aria-label="Next month">›</button>
      </div>
      <div className="kp-cal" role="group" aria-label="Kickoff day">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x, i) => <i key={i} aria-hidden="true">{x}</i>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />
          const k = ymd(d), wk = d.getDay() === 0 || d.getDay() === 6, past = d < today && k !== day
          return (
            <button type="button" key={k} disabled={past} aria-pressed={k === day} aria-label={dayText(k)}
              className={`${wk ? 'wk ' : ''}${k === ymd(today) ? 'today ' : ''}${k === day ? 'on' : ''}`}
              onClick={() => pick(k, time)}>{d.getDate()}</button>
          )
        })}
      </div>

      <div className="kp-label">Time (your time zone)</div>
      <div className="kp-chips">
        {TIMES.map(([v, l]) => (
          <button type="button" key={v} aria-pressed={v === time} className={v === time ? 'on' : ''} onClick={() => { setOther(false); pick(day, v) }}>{l}</button>
        ))}
        <button type="button" aria-pressed={other || (!!time && !usual)} className={other || (time && !usual) ? 'on' : ''}
          onClick={() => { setOther(true); if (!time) pick(day, '19:00') }}>{time && !usual ? timeText(time) : 'Other…'}</button>
      </div>
      {other && <TimeGrid value={time || '19:00'} onChange={(t) => pick(day, t)} onDone={() => setOther(false)} />}

      <div className="kp-sum">
        {day && time ? <>Kickoff: <b>{dayText(day)} · {timeText(time)}</b></> : <span className="muted">Pick a day and a time</span>}
      </div>
    </div>
  )
}

/** Hour, minute (every 5) and AM/PM as tap buttons. */
function TimeGrid({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone: () => void }) {
  const [h24, m] = value.split(':').map(Number)
  const pm = h24 >= 12, h12 = h24 % 12 || 12
  const set = (h: number, mm: number, p: boolean) => onChange(`${pad((h % 12) + (p ? 12 : 0))}:${pad(mm)}`)
  const mins = Array.from({ length: 12 }, (_, i) => i * 5)
  return (
    <div className="kp-grid">
      <div className="kp-label">Hour</div>
      <div className="kp-row six">
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
          <button type="button" key={h} aria-pressed={h === h12} className={h === h12 ? 'on' : ''} onClick={() => set(h, m, pm)}>{h}</button>
        ))}
      </div>
      <div className="kp-label">Minute</div>
      <div className="kp-row six">
        {mins.map((x) => (
          <button type="button" key={x} aria-pressed={x === m} className={x === m ? 'on' : ''} onClick={() => set(h12, x, pm)}>:{pad(x)}</button>
        ))}
      </div>
      <div className="kp-row two">
        <button type="button" aria-pressed={!pm} className={!pm ? 'on' : ''} onClick={() => set(h12, m, false)}>AM</button>
        <button type="button" aria-pressed={pm} className={pm ? 'on' : ''} onClick={() => set(h12, m, true)}>PM</button>
      </div>
      <button type="button" className="kp-done" onClick={onDone}>Done</button>
    </div>
  )
}
