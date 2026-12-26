/* Casino-floor line icons for the tab bar (crown, chip stack, cards, the book, the posted house-rules sign, pit boss key), and the app's wordmark. Drawn inline so there is nothing to download. */
const base = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

export const icons = {
  standings: <svg {...base}><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z" /><path d="M5 21h14" /></svg>,
  bet: <svg {...base}><ellipse cx="12" cy="6.5" rx="8" ry="3" /><path d="M4 6.5v4.5c0 1.7 3.6 3 8 3s8-1.3 8-3V6.5" /><path d="M4 11v4.5c0 1.7 3.6 3 8 3s8-1.3 8-3V11" /></svg>,
  mine: <svg {...base}><rect x="3.5" y="5" width="11" height="15" rx="2" /><path d="M15.5 6.3l3.4.9a2 2 0 0 1 1.4 2.4l-2.7 10.2a2 2 0 0 1-2.4 1.4l-1.2-.3" /><path d="M9 16l-2.3-2.3a1.4 1.4 0 0 1 2.3-1.5 1.4 1.4 0 0 1 2.3 1.5z" /></svg>,
  log: <svg {...base}><path d="M5 4.5h11.5A2.5 2.5 0 0 1 19 7v13.5H7.5A2.5 2.5 0 0 1 5 18z" /><path d="M5 18a2.5 2.5 0 0 1 2.5-2.5H19M9 8.5h6M9 11.5h4" /></svg>,
  rules: <svg {...base}><path d="M12 2.5v2.5M12 5L5.5 10M12 5l6.5 5" /><circle cx="12" cy="2.8" r=".6" /><rect x="3.5" y="10" width="17" height="11" rx="2" /><path d="M10.5 13.3l1.5-1.3 1.5 1.3-1.5 1.3zM7.5 17h9M9 19h6" /></svg>,
  admin: <svg {...base}><circle cx="8" cy="15" r="4.5" /><path d="M11.2 11.8L20 3M16.5 6.5l2.5 2.5M14.5 8.5l2 2" /></svg>,
}

/** Neon rooster badge (a cyan neon rooster in a pink neon ring) plus the name, used in the header and on the sign-in card. */
export function Wordmark({ dark = false }: { dark?: boolean }) {
  return (
    <span className={'wordmark' + (dark ? ' dark' : '')}>
      <svg className="wm-badge" width="34" height="34" viewBox="0 0 64 64" aria-hidden="true">
        <defs>
          <filter id="wm-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="1.3" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <circle cx="32" cy="32" r="30" fill="#0a0710" />
        <circle cx="32" cy="32" r="28" fill="none" stroke="#ff4fae" strokeWidth="2.4" filter="url(#wm-glow)" />
        <g className="wm-rooster" filter="url(#wm-glow)" transform="translate(4.5 4) scale(.86)" fill="none" stroke="#7ff6ff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          <path d="M24 36C14 30 10 18 14 8C16 18 20 24 26 28Z" />
          <path d="M24 38C12 36 6 26 6 16C10 26 16 30 26 32Z" />
          <path d="M25 40C14 42 6 36 4 28C10 34 18 36 26 35Z" />
          <path d="M22 34C22 26 30 24 36 26L40 18C40 14 44 12 47 13C50 14 51 17 50 20L47 24C49 30 48 38 42 43C36 48 26 47 23 42Z" />
          <path d="M42 13C41 9 44 8 45 10C45 7 48 7 48 10C49 8 52 9 50 13Z" stroke="#ff5a6e" />
          <path d="M50 16L55 18L50 19Z" fill="#ffd84a" stroke="none" />
          <path d="M49 20C50 23 48 24 47 22Z" stroke="#ff5a6e" />
          <path d="M33 46L32 54M32 54L29 56M32 54L35 56M38 45L39 54M39 54L36 56M39 54L42 56" stroke="#ffd84a" strokeWidth="1.8" />
        </g>
      </svg>
      <span className="wm-text"><span className="wm-kob">KOB&apos;s </span><span className="wm-top">Playoff</span><span className="wm-bottom">Challenge</span></span>
    </span>
  )
}
