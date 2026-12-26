import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import './payNag.css'

/** Where the entry fee goes. */
const VENMO_USER = 'Rachelle-Obrien-1'
const PAYPAL_ME = 'kevinobrien1777'
const FEE = 40
const NOTE = 'KOB Playoff Challenge Pool'
/** Closing the banner hides it for this long; then it comes back until the player is marked paid. */
const SNOOZE_MS = 8 * 60 * 60 * 1000
const KEY = 'payNagHiddenUntil'

/**
 * Shown on every screen until a commissioner ticks Paid for this player. The X hides it for 8 hours on this
 * device, unless a commissioner has switched on "can't be closed" (pool_settings.pay_nag_locked).
 * Sits right under the app header, takes about a quarter of the screen, and sticks to the top while scrolling.
 * `version` changes every time the shared pool data reloads (about once a minute), which re-checks both.
 */
export function PayNag({ version }: { version: number }) {
  // null until the setting has loaded.
  const [locked, setLocked] = useState<boolean | null>(null)
  const [until, setUntil] = useState(() => Number(localStorage.getItem(KEY) ?? 0))
  useEffect(() => {
    supabase.from('pool_settings').select('*').limit(1)
      .then(({ data }) => setLocked(Boolean((data?.[0] as { pay_nag_locked?: boolean } | undefined)?.pay_nag_locked)))
  }, [version])

  const snoozed = Date.now() < until
  // A closed banner stays closed while the setting loads, so it never flashes back for a moment.
  if (snoozed && locked !== true) return null

  const close = () => {
    const t = Date.now() + SNOOZE_MS
    localStorage.setItem(KEY, String(t))
    setUntil(t)
  }
  const venmo = `https://venmo.com/${VENMO_USER}?txn=pay&amount=${FEE}&note=${encodeURIComponent(NOTE)}`
  // The short paypal.me address is the one phones hand to the PayPal app. No currency code: with one,
  // the app drops the amount. PayPal links can't carry a note, so the banner asks for it in words.
  const paypal = `https://paypal.me/${PAYPAL_ME}/${FEE}`
  return (
    <div className="pay-nag" role="alert">
      {locked === false && <button className="pn-x" aria-label="Hide for now" onClick={close}>×</button>}
      <div className="pn-title">Give the man his money</div>
      <div className="pn-sub">${FEE} entry fee to Kevin. This goes away once he marks you paid.</div>
      <div className="pn-btns">
        <a className="pn-btn venmo" href={venmo} target="_blank" rel="noreferrer">Pay ${FEE} with Venmo</a>
        <a className="pn-btn paypal" href={paypal} target="_blank" rel="noreferrer">Pay ${FEE} with PayPal</a>
      </div>
      <div className="pn-sub">Paying with PayPal? Add the note "{NOTE}".</div>
    </div>
  )
}
