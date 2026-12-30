// Web Push sender using only WebCrypto and fetch (RFC 8291 aes128gcm payload encryption + RFC 8292 VAPID).
// No npm package: the usual web-push library leans on Node crypto calls the edge runtime doesn't fully have.

const enc = new TextEncoder()

export function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
export function bytesToB64url(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data))
}

export type Vapid = { publicKey: string; privateKey: string; subject: string }
export type Subscription = { endpoint: string; p256dh: string; auth: string }

async function vapidKey(v: Vapid): Promise<CryptoKey> {
  const pub = b64urlToBytes(v.publicKey)
  const jwk = { kty: 'EC', crv: 'P-256', x: bytesToB64url(pub.slice(1, 33)), y: bytesToB64url(pub.slice(33, 65)), d: v.privateKey, ext: true }
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
}

/** The VAPID Authorization header value for one push service origin. */
export async function vapidAuth(endpoint: string, v: Vapid, key?: CryptoKey): Promise<string> {
  const aud = new URL(endpoint).origin
  const head = bytesToB64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const body = bytesToB64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 3600, sub: v.subject })))
  const k = key ?? await vapidKey(v)
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(head + '.' + body)))
  return `vapid t=${head}.${body}.${bytesToB64url(sig)}, k=${v.publicKey}`
}

/** Encrypts a payload for one subscription (single aes128gcm record). */
export async function encrypt(sub: Subscription, payload: Uint8Array): Promise<Uint8Array> {
  const uaPublic = b64urlToBytes(sub.p256dh)
  const authSecret = b64urlToBytes(sub.auth)
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey))
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256))

  const prkKey = await hmac(authSecret, ecdh)
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const prk = await hmac(salt, ikm)
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16)
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12)

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))))
  const rs = new Uint8Array([0, 0, 16, 0]) // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher)
}

/** Sends one push. Returns the push service's HTTP status (201 = accepted; 404/410 = subscription gone). */
export async function sendPush(sub: Subscription, data: unknown, v: Vapid, opts: { ttl?: number; urgency?: string; topic?: string; key?: CryptoKey } = {}): Promise<number> {
  const body = await encrypt(sub, enc.encode(JSON.stringify(data)))
  const headers: Record<string, string> = {
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(opts.ttl ?? 6 * 3600),
    Urgency: opts.urgency ?? 'high',
    Authorization: await vapidAuth(sub.endpoint, v, opts.key),
  }
  // Apple answers 400 unless the topic is valid base64url, and "final" (5 characters) isn't: pad to a multiple of 4.
  if (opts.topic) { const t = opts.topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32); headers.Topic = t.padEnd(Math.ceil(t.length / 4) * 4, '_') }
  const res = await fetch(sub.endpoint, { method: 'POST', headers, body })
  if (res.status >= 400) console.log('push refused', new URL(sub.endpoint).host, res.status, (await res.text()).slice(0, 200))
  else await res.body?.cancel()
  return res.status
}

export { vapidKey }
