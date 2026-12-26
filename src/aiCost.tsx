/* Admin > AI costs: what the Claude calls behind Chet, Buster and the storylines have cost.
   The edge functions log every call's model and tokens (table ai_usage); ai_spend() prices them. */
import { useCallback, useEffect, useState } from 'react'
import { errText, supabase } from './supabase'
import './aiCost.css'

type Row = { feature: string; calls_today: number; today: number; calls_week: number; week: number; calls_total: number; total: number; since: string }

const LABEL: Record<string, [string, string]> = {
  live: ['Live storylines', 'Chet\'s lines on Standings while games are on'],
  recap: ['After-game recap', 'The payout receipt once a game settles'],
  greet: ['Welcome lines', 'One per new player'],
  chet_chat: ['Chet in Table Talk', 'Answers to @Chet and his chime-ins'],
  buster_chat: ['Buster in Table Talk', 'Answers to @Buster and his rare lines'],
}

/** $0.0042 -> "<1¢", $0.37 -> "$0.37", $12.5 -> "$12.50" */
export const money = (n: number) => (n > 0 && n < 0.01 ? '<1¢' : '$' + n.toFixed(2))

export function AiCosts() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    setErr('')
    const { data, error } = await supabase.rpc('ai_spend')
    if (error) { setErr(errText(error)); setRows([]); return }
    setRows(((data ?? []) as Row[]).map((r) => ({ ...r, today: Number(r.today), week: Number(r.week), total: Number(r.total) })))
  }, [])
  useEffect(() => { load() }, [load])

  const sum = (k: 'today' | 'week' | 'total') => (rows ?? []).reduce((a, r) => a + r[k], 0)
  const calls = (k: 'calls_today' | 'calls_week' | 'calls_total') => (rows ?? []).reduce((a, r) => a + r[k], 0)
  const since = (rows ?? []).map((r) => r.since).filter(Boolean).sort()[0]
  const sinceText = since ? new Date(since).toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'today'

  return (
    <section className="card ai-cost">
      <div className="ai-h"><h2>AI costs</h2><button className="linkish" onClick={load}>Refresh</button></div>
      <p className="muted small">What Chet, Buster and the storylines have cost on your Claude API key. Counted from {sinceText}, Eastern time.</p>
      {err && <p className="error small">{err}</p>}
      {rows === null ? <p className="muted">Loading…</p> : (
        <>
          <div className="ai-tiles">
            <div><span>Today</span><b>{money(sum('today'))}</b><em>{calls('calls_today')} calls</em></div>
            <div><span>Last 7 days</span><b>{money(sum('week'))}</b><em>{calls('calls_week')} calls</em></div>
            <div><span>Since {sinceText}</span><b>{money(sum('total'))}</b><em>{calls('calls_total')} calls</em></div>
          </div>
          {rows.length === 0 ? <p className="muted small">No AI calls logged yet. The first one shows up here within a minute.</p> : (
            <table className="ai-t">
              <thead><tr><th>Feature</th><th>Today</th><th>7 days</th><th>Total</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const [name, what] = LABEL[r.feature] ?? [r.feature, '']
                  return (
                    <tr key={r.feature}>
                      <td><b>{name}</b>{what && <small>{what}</small>}</td>
                      <td>{money(r.today)}</td><td>{money(r.week)}</td>
                      <td>{money(r.total)}<small>{r.calls_total} × {money(r.calls_total ? r.total / r.calls_total : 0)}</small></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <p className="muted small ai-foot">Priced at Claude Opus 5.5 rates ($4 per million tokens in, $20 out, $0.20 for cached reads). Your Anthropic Console bill is the final word; this is close but not exact.</p>
        </>
      )}
    </section>
  )
}
