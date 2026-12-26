// Keeps kickoff times (and so the betting lock) in step with the NFL schedule.
//
// Called every minute by the database (kickoff_tick) while a check is due. The database decides which games
// to check and what to do with the answer; this only asks the feed. It takes no input, and kickoff_claim
// limits how often it can run, so calling it from outside does nothing useful.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { lookUp, type Game } from './feed.ts'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function get(url: string) {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'playoff-pool-scores/1.0' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`feed ${res.status}`)
  return await res.json()
}

Deno.serve(async () => {
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: claim, error } = await db.rpc('kickoff_claim')
    if (error) throw error
    if (!claim) return json({ ok: true, checked: 0 })
    const { rows, ok, unmatched } = await lookUp(claim.games as Game[], get)
    const { data: moved, error: applyErr } = await db.rpc('kickoff_apply', { p_rows: rows, p_all: claim.all, p_ok: ok })
    if (applyErr) throw applyErr
    if (moved?.length) console.log('kickoff-sync moved', JSON.stringify(moved))
    return json({ ok, checked: rows.length, unmatched, moved: moved?.length ?? 0 })
  } catch (e) {
    console.error('kickoff-sync', e)
    return json({ ok: false }, 500)
  }
})
