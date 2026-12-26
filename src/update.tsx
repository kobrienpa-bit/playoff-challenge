/* Tells people when a newer version of the app has been published, so a tab left open
   doesn't keep running old code after a deploy. */
import { useEffect, useState } from 'react'

const scriptOf = (html: string) => html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null

export function UpdateBar() {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    const mine = scriptOf(document.documentElement.innerHTML)
    if (!mine) return // dev server: nothing to compare
    let stop = false
    const check = async () => {
      if (stop || document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/', { cache: 'no-store' })
        const latest = scriptOf(await res.text())
        if (!stop && latest && latest !== mine) setStale(true)
      } catch { /* offline: try again later */ }
    }
    const t = setInterval(check, 5 * 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check) }
  }, [])
  if (!stale) return null
  return (
    <button className="update-bar" onClick={() => window.location.reload()}>
      New version available · <b>Tap to refresh</b>
    </button>
  )
}
