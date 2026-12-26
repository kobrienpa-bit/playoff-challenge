/* "Put Chet on your home screen": a dismissible card that shows each phone how to add the pool as a
   home screen app. Android Chrome gets a real Install button; iPhone gets Safari's Share > Add to Home Screen
   steps (Apple allows no install button). Hidden on computers, inside the installed app, and once closed. */
import { useEffect, useState } from 'react'
import { ChetFace } from './chetUi'
import './install.css'

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const KEY = 'homeTipClosed'

// Chrome can fire this before React draws anything, so it's caught as soon as this file loads.
let deferred: PromptEvent | null = null
const listeners = new Set<() => void>()
const ping = () => listeners.forEach((f) => f())
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as PromptEvent; ping() })
  window.addEventListener('appinstalled', () => { deferred = null; localStorage.setItem(KEY, '1'); ping() })
}

/** True inside the home screen app (no browser bar). */
export const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  window.matchMedia('(display-mode: fullscreen)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

type Phone = 'iphone-safari' | 'iphone-chrome' | 'iphone-other' | 'android' | 'none'
function phone(): Phone {
  const ua = navigator.userAgent
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  if (ios) {
    if (/CriOS/.test(ua)) return 'iphone-chrome'
    // Firefox, Edge, the Google app, and apps that open links inside themselves (Facebook, Instagram, ...).
    if (/FxiOS|EdgiOS|GSA\/|FBAN|FBAV|Instagram|Line\/|Snapchat|LinkedInApp/.test(ua)) return 'iphone-other'
    return 'iphone-safari'
  }
  if (/Android/.test(ua)) return 'android'
  return 'none'
}

/** Apple's Share icon (box with an arrow up), drawn small to sit inside a sentence. */
const ShareIcon = () => (
  <svg className="ht-ico" width="16" height="18" viewBox="0 0 16 20" aria-label="Share" role="img">
    <path d="M8 1v12M4 5l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M5 8H2.5v10.5h11V8H11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
)
const PlusIcon = () => (
  <svg className="ht-ico" width="16" height="16" viewBox="0 0 16 16" aria-label="Add" role="img">
    <rect x="1" y="1" width="14" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <path d="M8 4.5v7M4.5 8h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
)
const DotsIcon = () => (
  <svg className="ht-ico" width="6" height="16" viewBox="0 0 6 16" aria-label="Menu" role="img">
    <circle cx="3" cy="3" r="1.6" fill="currentColor" /><circle cx="3" cy="8" r="1.6" fill="currentColor" /><circle cx="3" cy="13" r="1.6" fill="currentColor" />
  </svg>
)

/**
 * `where` only changes the wording: on the sign-in screen it says to install first, so players sign in once,
 * inside the home screen app.
 */
export function HomeScreenTip({ where = 'app' }: { where?: 'app' | 'signin' }) {
  const [closed, setClosed] = useState(() => localStorage.getItem(KEY) === '1' || new URLSearchParams(location.search).has('nohome'))
  const [canPrompt, setCanPrompt] = useState(Boolean(deferred))
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const f = () => { setCanPrompt(Boolean(deferred)); if (localStorage.getItem(KEY) === '1') setClosed(true) }
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  // ?home=1 brings the card back on this device (for anyone who closed it and changed their mind).
  useEffect(() => {
    if (new URLSearchParams(location.search).has('home')) { localStorage.removeItem(KEY); setClosed(false) }
  }, [])

  const kind = phone()
  if (closed || kind === 'none' || isInstalled()) return null

  const close = () => { localStorage.setItem(KEY, '1'); setClosed(true) }
  const install = async () => {
    if (!deferred) return
    await deferred.prompt()
    const { outcome } = await deferred.userChoice
    deferred = null
    setCanPrompt(false)
    if (outcome === 'accepted') close()
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.origin); setCopied(true) } catch { /* the link is shown anyway */ }
  }

  const signinNote = where === 'signin'
    ? 'Do this before you sign in, then sign in from the new icon.'
    : kind.startsWith('iphone') ? 'Then open the pool from the new icon. It keeps its own sign-in, so sign in there once more.' : null

  return (
    <aside className="home-tip" aria-label="Add the pool to your home screen">
      <button className="ht-x" onClick={close} aria-label="Close">×</button>
      <div className="ht-head">
        <ChetFace size={40} />
        <div>
          <h3>Put Chet on your home screen</h3>
          <p className="ht-sub">One tap to the pool, full screen, no app store.</p>
        </div>
      </div>

      {kind === 'android' && canPrompt && (
        <button className="primary ht-install" onClick={install}>Add to home screen</button>
      )}
      {kind === 'android' && !canPrompt && (
        <ol className="ht-steps">
          <li>Tap the menu <DotsIcon /> at the top right of Chrome.</li>
          <li>Tap <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Install</b>.</li>
        </ol>
      )}
      {kind === 'iphone-safari' && (
        <ol className="ht-steps">
          <li>Tap Share <ShareIcon /> at the bottom of Safari. (On the newest iPhones, tap <b>•••</b> first.)</li>
          <li>Scroll down and tap <b>Add to Home Screen</b> <PlusIcon />, then <b>Add</b>.</li>
        </ol>
      )}
      {kind === 'iphone-chrome' && (
        <ol className="ht-steps">
          <li>Tap Share <ShareIcon /> at the top right, next to the address bar.</li>
          <li>Tap <b>Add to Home Screen</b> <PlusIcon />, then <b>Add</b>.</li>
        </ol>
      )}
      {kind === 'iphone-other' && (
        <>
          <ol className="ht-steps">
            <li>Open this page in <b>Safari</b>: copy the link and paste it into Safari.</li>
            <li>In Safari, tap Share <ShareIcon />, then <b>Add to Home Screen</b> <PlusIcon />.</li>
          </ol>
          <button className="ht-copy" onClick={copy}>{copied ? 'Copied ✓' : 'Copy the link'}</button>
        </>
      )}
      {signinNote && <p className="ht-note">{signinNote}</p>}
      <button className="ht-later" onClick={close}>No thanks</button>
    </aside>
  )
}
