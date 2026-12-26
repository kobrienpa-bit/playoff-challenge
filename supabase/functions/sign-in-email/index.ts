// Sends the sign-in emails (link + code). Supabase Auth calls it through the "Send Email" auth hook, instead of
// sending over SMTP itself, because SMTP can't set a reply-to. Replies go to the REPLY_TO secret (comma separated).
//
// To go back to plain SMTP: Supabase dashboard > Authentication > Auth Hooks > disable the Send Email hook. The SMTP
// settings and email templates are still in place. Keep the wording here the same as those templates.
//
// Deployed with verify_jwt off: every call must carry a valid signature made with SEND_EMAIL_HOOK_SECRET.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { Webhook } from 'npm:standardwebhooks@1.0.0'

const FROM = 'Playoff Challenge <playoffs@pool.rostlabs.com>'

type Payload = {
  user: { email: string }
  email_data: { token: string; token_hash: string; redirect_to: string; email_action_type: string }
}

const COPY: Record<string, { subject: string; intro: string; button: string }> = {
  signup: {
    subject: 'Confirm your email address',
    intro: 'Follow the link below to confirm this email address and finish signing up.',
    button: 'Confirm email address',
  },
  magiclink: {
    subject: 'Your sign-in link',
    intro: 'Follow the link below to sign in. This link expires shortly and can only be used once.',
    button: 'Sign in',
  },
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const fail = (status: number, message: string) => {
  console.error(`sign-in-email ${status}: ${message}`)
  return reply({ error: { http_code: status, message } }, status)
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

Deno.serve(async (req) => {
  const secret = Deno.env.get('SEND_EMAIL_HOOK_SECRET')
  const key = Deno.env.get('RESEND_API_KEY')
  if (!secret || !key) return fail(500, 'Sign-in emails are not set up yet.')

  const raw = await req.text()
  let p: Payload
  try {
    p = new Webhook(secret.trim().replace('v1,whsec_', '')).verify(raw, Object.fromEntries(req.headers)) as Payload
  } catch {
    return fail(401, 'Bad signature.')
  }

  const { token, token_hash, redirect_to, email_action_type: type } = p.email_data
  const copy = COPY[type]
  // The app only signs people in by email, so no other kind of email is expected.
  if (!copy) return fail(400, `No email is set up for "${type}".`)

  const link = `${Deno.env.get('SUPABASE_URL')}/auth/v1/verify?token=${encodeURIComponent(token_hash)}&type=${type}&redirect_to=${encodeURIComponent(redirect_to)}`
  const replyTo = (Deno.env.get('REPLY_TO') ?? '').split(',').map((s) => s.trim()).filter(Boolean)

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `sign-in-${req.headers.get('webhook-id')}`, // a repeated call never sends twice
      },
      body: JSON.stringify({
        from: FROM,
        to: [p.user.email],
        ...(replyTo.length ? { reply_to: replyTo } : {}),
        subject: copy.subject,
        html: `<h2>${copy.subject}</h2>\n\n<p>${copy.intro}</p>\n<p><a href="${esc(link)}">${copy.button}</a></p>\n<p>Or type this code in the app: <b>${esc(token)}</b></p>\n`,
        text: `${copy.subject}\n\n${copy.intro}\n\n${copy.button}: ${link}\n\nOr type this code in the app: ${token}\n`,
      }),
      signal: AbortSignal.timeout(4000), // Auth gives up on the hook after 5 seconds
    })
    if (!r.ok) return fail(502, `The email didn't send (${r.status}). Please try again.`)
    return reply({})
  } catch {
    return fail(502, "The email didn't send. Please try again.")
  }
})
