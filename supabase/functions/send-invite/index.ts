// Emails an invited player a link to the app. Only a commissioner can call it, and only for an email
// that is already on the invite list. Sends through Resend with the RESEND_API_KEY secret.
// Replies go to the addresses in the REPLY_TO secret (comma separated).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const APP_URL = 'https://pool.rostlabs.com'
const FROM = "KOB's Playoff Challenge <playoffs@pool.rostlabs.com>"
const REPLY_TO = (Deno.env.get('REPLY_TO') ?? '').split(',').map((s) => s.trim()).filter(Boolean)

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

function html(name: string, email: string, from: string) {
  return `<!DOCTYPE html><html><body style="margin:0;background:#07090c;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#f2f4f7">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:480px;background:#160406;border:3px solid #c9952b;border-radius:16px" cellspacing="0" cellpadding="0"><tr><td style="padding:28px 26px">
<div style="font:italic 22px Georgia,serif;color:#ff7ac0">KOB's</div>
<div style="font:bold 28px Arial,Helvetica,sans-serif;letter-spacing:1px;color:#ffc43d;text-transform:uppercase;margin-bottom:18px">Playoff Challenge</div>
<p style="font-size:17px;line-height:1.5;margin:0 0 12px">Hey ${esc(name)}, you're in.</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 12px;color:#e9c9a0">${esc(from)} added you to the pool. You start with a <b style="color:#ffd84a">$200</b> bankroll, bet the spreads and totals each round, and whoever has the most at the end of the Super Bowl takes the pot.</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 22px;color:#e9c9a0">Open the app and sign in with <b style="color:#fff">${esc(email)}</b>. We'll email you a sign-in link, no password needed.</p>
<a href="${APP_URL}" style="display:inline-block;background:#2bff88;color:#04120a;font-weight:bold;font-size:17px;text-decoration:none;padding:14px 26px;border-radius:99px">Open the pool</a>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:26px 0 0;border-top:1px solid #4a2a12"><tr><td style="padding:18px 0 0">
<div style="font:bold 16px Arial,Helvetica,sans-serif;color:#ff7ac0;text-transform:uppercase;letter-spacing:.5px;margin:0 0 4px">Add it to your home screen</div>
<p style="font-size:14px;line-height:1.5;margin:0 0 10px;color:#e9c9a0">It works like an app, full screen and one tap away, with no app store. Do this <b style="color:#fff">before you sign in</b>, then sign in from the new icon.</p>
<p style="font-size:14px;line-height:1.5;margin:0 0 4px;color:#ffd84a"><b>iPhone</b></p>
<p style="font-size:14px;line-height:1.5;margin:0 0 10px;color:#e9c9a0">Open the link in <b style="color:#fff">Safari</b>. Tap the Share button (the square with an arrow, under &bull;&bull;&bull; on the newest iPhones), then <b style="color:#fff">Add to Home Screen</b>, then <b style="color:#fff">Add</b>.</p>
<p style="font-size:14px;line-height:1.5;margin:0 0 4px;color:#ffd84a"><b>Android</b></p>
<p style="font-size:14px;line-height:1.5;margin:0;color:#e9c9a0">Open the link in <b style="color:#fff">Chrome</b> and tap <b style="color:#fff">Add to home screen</b> when the app offers it. Or tap Chrome's &#8942; menu, then <b style="color:#fff">Add to Home screen</b> (or Install app).</p>
</td></tr></table>
<p style="font-size:13px;color:#9a8a78;margin:20px 0 0">Link: <a href="${APP_URL}" style="color:#ffd84a">${APP_URL.replace('https://', '')}</a></p>
</td></tr></table></td></tr></table></body></html>`
}

/** The role in the caller's token. The gateway has already checked the signature (verify_jwt is on). */
function jwtRole(auth: string) {
  try {
    const part = auth.replace(/^Bearer /, '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(part)).role
  } catch {
    return null
  }
}

async function send(to: string[], name: string, signInEmail: string, subject: string) {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return json({ error: 'Invite emails are not set up yet.' }, 500)
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM,
      to,
      ...(REPLY_TO.length ? { reply_to: REPLY_TO } : {}),
      subject,
      html: html(name, signInEmail, 'Kevin'), // Ty: the email always says Kevin added you
      text: `Hey ${name}, you're in KOB's Playoff Challenge. Open ${APP_URL} and sign in with ${signInEmail}. We'll email you a sign-in link, no password needed.\n\nAdd it to your home screen (do this before you sign in, then sign in from the new icon):\n- iPhone: open the link in Safari, tap Share, then Add to Home Screen.\n- Android: open the link in Chrome, tap Add to home screen when the app offers it, or Chrome's menu > Add to Home screen.`,
    }),
  })
  if (!r.ok) return json({ error: `The email didn't send (${r.status}).` }, 502)
  return json({ ok: true })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const auth = req.headers.get('Authorization') ?? ''
    const url = Deno.env.get('SUPABASE_URL')!
    const { email, test } = await req.json().catch(() => ({}))
    // Test from the Supabase dashboard (service role only): sends a sample invite to the REPLY_TO addresses, nobody else.
    if (test === true && jwtRole(auth) === 'service_role') {
      if (!REPLY_TO.length) return json({ error: 'REPLY_TO is not set.' }, 500)
      return await send(REPLY_TO, 'there', 'you@example.com', "Test: KOB's Playoff Challenge invite")
    }
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
    const { data: u } = await asUser.auth.getUser()
    if (!u?.user) return json({ error: 'Sign in first.' }, 401)
    // Reads go through the caller's own access (row security): this project's service role has no table grants.
    const admin = asUser
    const { data: me } = await admin.from('players').select('display_name,is_admin').eq('id', u.user.id).maybeSingle()
    if (!me?.is_admin) return json({ error: 'Only a commissioner can send invites.' }, 403)

    const addr = String(email ?? '').trim().toLowerCase()
    const { data: inv } = await admin.from('invites').select('email,display_name').eq('email', addr).maybeSingle()
    if (!inv) return json({ error: 'That email is not on the invite list.' }, 404)

    return await send([inv.email], inv.display_name, inv.email, "You're in: KOB's Playoff Challenge")
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
