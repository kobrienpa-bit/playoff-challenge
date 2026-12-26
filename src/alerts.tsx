/* Push alerts: the "Turn on alerts" card (top of the app) and the Alerts settings on My bets.
   Each phone opts in once. The phone's push address goes to the database (save_push_subscription);
   the server sends the alerts (send-push). iPhones get push only inside the home screen app (iOS 16.4+). */
import { useCallback, useEffect, useState } from 'react'
import { errText, isDemo, supabase } from './supabase'
import { ChetFace } from './chetUi'
import { isInstalled } from './install'
import './alerts.css'

const PUBLIC_KEY = 'BD2mtsL6ENb7lCO6Yu7b-nnfxm0CAewa7YSrEZVvUmD8lWhoN4pCfOhW_dRLAT2inN_dTlA22pQcFsCpAjEFHls'
const TIP_KEY = 'alertsTipClosed'

type State = 'checking' | 'unsupported' | 'iphone-install' | 'denied' | 'off' | 'on'
export type Prefs = { lines: boolean; closing: boolean; settled: boolean; final: boolean; mentions: boolean }
const ALL_ON: Prefs = { lines: true, closing: true, settled: true, final: true, mentions: true }

const isIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function keyBytes(s: string) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

async function currentSub(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return (await reg?.pushManager.getSubscription()) ?? null
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON()
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_ua: navigator.userAgent,
  })
  if (error) throw error
}

// Everyone using the app shares one answer, so the card and the settings stay in step.
let shared: State = 'checking'
const subs = new Set<(s: State) => void>()
const set = (s: State) => { shared = s; subs.forEach((f) => f(s)) }

async function check() {
  if (isDemo) return set(new URLSearchParams(location.search).get('alerts') === 'on' ? 'on' : 'off') // demo screenshots
  if (!supported()) return set(isIphone() && !isInstalled() ? 'iphone-install' : 'unsupported')
  if (Notification.permission === 'denied') return set('denied')
  try {
    const sub = Notification.permission === 'granted' ? await currentSub() : null
    if (sub) {
      set('on')
      save(sub).catch(() => { /* tried again next visit */ }) // keeps the device tied to whoever is signed in now
    } else set('off')
  } catch { set('off') }
}
let checked = false

// Android's app-icon number counts the pool's alerts still sitting in the notification tray, and
// reading things inside the app doesn't remove them. So whenever the app is open on screen, clear
// this app's alerts from the tray (and any icon badge), which clears the number too.
async function clearShown() {
  if (document.visibilityState !== 'visible' || !('serviceWorker' in navigator)) return
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    const shown = (await reg?.getNotifications()) ?? []
    shown.forEach((n) => n.close())
    await (navigator as Navigator & { clearAppBadge?: () => Promise<void> }).clearAppBadge?.()
  } catch { /* nothing to clear */ }
}
if (typeof window !== 'undefined' && !isDemo) {
  clearShown()
  document.addEventListener('visibilitychange', clearShown)
  window.addEventListener('focus', clearShown)
}

export function useAlerts() {
  const [state, setState] = useState<State>(shared)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    subs.add(setState)
    setState(shared) // it may have changed between this component's first draw and now
    if (!checked) { checked = true; check() }
    return () => { subs.delete(setState) }
  }, [])

  const turnOn = useCallback(async () => {
    setErr('')
    setBusy(true)
    try {
      // Ask first, straight from the tap: Safari only shows the prompt for a direct tap.
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { set(perm === 'denied' ? 'denied' : 'off'); return false }
      const reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' })
      await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription())
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUBLIC_KEY) })
      await save(sub)
      set('on')
      return true
    } catch (e) {
      setErr('Couldn\'t turn on alerts: ' + errText(e))
      return false
    } finally { setBusy(false) }
  }, [])

  const turnOff = useCallback(async () => {
    setErr('')
    setBusy(true)
    try {
      const sub = await currentSub()
      if (sub) {
        await supabase.rpc('delete_push_subscription', { p_endpoint: sub.endpoint })
        await sub.unsubscribe()
      }
      set('off')
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }, [])

  const test = useCallback(async () => {
    setErr('')
    setBusy(true)
    try {
      const { error } = await supabase.rpc('send_test_push')
      if (error) throw error
      await supabase.functions.invoke('send-push', { body: {} })
      return true
    } catch (e) { setErr(errText(e)); return false } finally { setBusy(false) }
  }, [])

  return { state, busy, err, turnOn, turnOff, test }
}

/** The card at the top of the app, until the player turns alerts on or closes it. */
export function AlertsTip() {
  const { state, busy, err, turnOn } = useAlerts()
  const [closed, setClosed] = useState(() => localStorage.getItem(TIP_KEY) === '1')
  const [done, setDone] = useState(false)
  if (closed || (state !== 'off' && !done)) return null
  const close = () => { localStorage.setItem(TIP_KEY, '1'); setClosed(true) }
  return (
    <aside className="home-tip alerts-tip" aria-label="Turn on alerts">
      <button className="ht-x" onClick={close} aria-label="Close">×</button>
      <div className="ht-head">
        <ChetFace size={40} />
        <div>
          <h3>{done ? 'Alerts are on' : 'Let Chet ping you'}</h3>
          <p className="ht-sub">{done
            ? 'Change which ones you get any time on My bets.'
            : 'When lines go up, 30 minutes before betting closes, and when bets settle.'}</p>
        </div>
      </div>
      {done
        ? <button className="ht-later" onClick={close}>Got it</button>
        : <>
            <button className="primary ht-install" disabled={busy} onClick={async () => { if (await turnOn()) setDone(true) }}>
              {busy ? 'Turning on…' : 'Turn on alerts'}
            </button>
            {err && <p className="error small">{err}</p>}
            <button className="ht-later" onClick={close}>Not now</button>
          </>}
    </aside>
  )
}

const LABELS: [keyof Prefs, string, string][] = [
  ['lines', 'Lines are up', 'A game is posted for betting, or a posted line moves'],
  ['closing', 'Betting closes soon', '30 minutes before kickoff, with your own bet status'],
  ['settled', 'Bets settled', 'Final score and how your bets did'],
  ['final', 'Final results', 'Final standings after the last game'],
  ['mentions', '@ mentions', 'Someone calls you out or replies to you in Table Talk, or Chet answers you'],
]

/** Alerts section on My bets: on/off for this phone, which alerts, and a test. */
export function AlertsSettings({ playerId }: { playerId: string }) {
  const { state, busy, err, turnOn, turnOff, test } = useAlerts()
  const [prefs, setPrefs] = useState<Prefs>(ALL_ON)
  const [sent, setSent] = useState(false)
  useEffect(() => {
    if (isDemo) return
    supabase.from('push_prefs').select('lines,closing,settled,final,mentions').eq('player_id', playerId).maybeSingle()
      .then(({ data }) => { if (data) setPrefs(data as Prefs) })
  }, [playerId])
  const flip = async (k: keyof Prefs) => {
    const next = { ...prefs, [k]: !prefs[k] }
    setPrefs(next)
    const { error } = await supabase.from('push_prefs').upsert({ player_id: playerId, ...next })
    if (error) setPrefs(prefs)
  }

  return (
    <section className="card alerts-set" aria-label="Alerts">
      <div className="as-head">
        <h3>Alerts</h3>
        {state === 'on' && <span className="as-on">On for this phone</span>}
      </div>
      {state === 'checking' && <p className="muted small">Checking…</p>}
      {state === 'unsupported' && <p className="muted small">This browser can't get alerts. On a phone, use Chrome (Android) or the home screen app (iPhone).</p>}
      {state === 'iphone-install' && (
        <p className="muted small">On iPhone, alerts work only in the home screen app. Add the pool to your home screen (<a href="/?home=1">show me how</a>), open it from the icon, and turn alerts on there.</p>
      )}
      {state === 'denied' && <p className="muted small">Alerts are blocked for this app in your phone's settings. Allow notifications for it there, then come back.</p>}
      {state === 'off' && (
        <>
          <p className="muted small">Get a ping on this phone when lines go up, 30 minutes before betting closes, and when bets settle.</p>
          <button className="primary" disabled={busy} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on alerts'}</button>
        </>
      )}
      {state === 'on' && (
        <>
          <ul className="as-list">
            {LABELS.map(([k, label, hint]) => (
              <li key={k}>
                <label>
                  <input type="checkbox" checked={prefs[k]} onChange={() => flip(k)} />
                  <span><b>{label}</b><span className="muted small">{hint}</span></span>
                </label>
              </li>
            ))}
          </ul>
          <div className="as-actions">
            <button disabled={busy} onClick={async () => { if (await test()) setSent(true) }}>{sent ? 'Sent. Check your phone' : 'Send me a test'}</button>
            <button className="link" disabled={busy} onClick={turnOff}>Turn off on this phone</button>
          </div>
        </>
      )}
      {err && <p className="error small">{err}</p>}
    </section>
  )
}
