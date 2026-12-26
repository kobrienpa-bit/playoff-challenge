// send-push: delivers queued pool alerts to players' phones (Web Push).
//
// pg_cron job push-tick calls this (through pg_net) when alerts are ready; the app also calls it right
// after "Send me a test". Calling it only delivers what the database has already queued, so it needs no sign-in.
// push_claim (service key) composes the alerts and marks them sent; dead devices are removed via push_report.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { sendPush, vapidKey, type Vapid } from './webpush.ts'

const PUBLIC_KEY = 'BD2mtsL6ENb7lCO6Yu7b-nnfxm0CAewa7YSrEZVvUmD8lWhoN4pCfOhW_dRLAT2inN_dTlA22pQcFsCpAjEFHls'
const SUBJECT = 'https://pool.rostlabs.com'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Row = { endpoint: string; p256dh: string; auth: string; payload: { title: string; body: string; url: string; tag: string } }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { data: rows, error } = await db.rpc('push_claim')
  if (error) return json({ ok: false, error: error.message }, 500)
  const list = (rows ?? []) as Row[]
  if (!list.length) return json({ ok: true, sent: 0 })

  const { data: priv, error: kerr } = await db.rpc('push_vapid')
  if (kerr || !priv) return json({ ok: false, error: 'no VAPID key' }, 500)
  const v: Vapid = { publicKey: PUBLIC_KEY, privateKey: String(priv), subject: SUBJECT }
  const key = await vapidKey(v)

  const gone: string[] = [], ok: string[] = [], failed: { status: number; host: string }[] = []
  // A handful at a time, so 50 players' phones go out in a few seconds without flooding anyone.
  for (let i = 0; i < list.length; i += 10) {
    await Promise.all(list.slice(i, i + 10).map(async (r) => {
      try {
        const status = await sendPush(r, r.payload, v, { key, topic: r.payload.tag })
        if (status >= 200 && status < 300) ok.push(r.endpoint)
        else if (status === 404 || status === 410) gone.push(r.endpoint)
        else failed.push({ status, host: new URL(r.endpoint).host })
      } catch (_e) {
        failed.push({ status: 0, host: new URL(r.endpoint).host })
      }
    }))
  }
  await db.rpc('push_report', { p_gone: gone, p_ok: ok })
  return json({ ok: true, sent: ok.length, gone: gone.length, failed })
})
