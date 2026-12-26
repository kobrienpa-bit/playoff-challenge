// Draws the home screen app icons (neon rooster, same drawing as the header badge in src/icons.tsx)
// into public/icons before each build, so no image files need to be kept by hand.
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, writeFileSync } from 'node:fs'

const rooster = `
<circle cx="32" cy="32" r="28" fill="none" stroke="#ff4fae" stroke-width="2.4" filter="url(#g)"/>
<g filter="url(#g)" transform="translate(4.5 4) scale(.86)" fill="none" stroke="#7ff6ff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
<path d="M24 36C14 30 10 18 14 8C16 18 20 24 26 28Z"/><path d="M24 38C12 36 6 26 6 16C10 26 16 30 26 32Z"/><path d="M25 40C14 42 6 36 4 28C10 34 18 36 26 35Z"/>
<path d="M22 34C22 26 30 24 36 26L40 18C40 14 44 12 47 13C50 14 51 17 50 20L47 24C49 30 48 38 42 43C36 48 26 47 23 42Z"/>
<path d="M42 13C41 9 44 8 45 10C45 7 48 7 48 10C49 8 52 9 50 13Z" stroke="#ff5a6e"/><path d="M50 16L55 18L50 19Z" fill="#ffd84a" stroke="none"/>
<path d="M49 20C50 23 48 24 47 22Z" stroke="#ff5a6e"/>
<path d="M33 46L32 54M32 54L29 56M32 54L35 56M38 45L39 54M39 54L36 56M39 54L42 56" stroke="#ffd84a" stroke-width="1.8"/></g>`

/** k = how much of the square the ring fills (smaller leaves room for Android's round masks). */
const svg = (k) => {
  const t = (64 - 64 * k) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs><filter id="g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.1" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<radialGradient id="bg" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="#2a0b22"/><stop offset=".6" stop-color="#12060f"/><stop offset="1" stop-color="#07040a"/></radialGradient></defs>
<rect width="64" height="64" fill="url(#bg)"/><g transform="translate(${t} ${t}) scale(${k})">${rooster}</g></svg>`
}

const out = new URL('../public/icons/', import.meta.url)
mkdirSync(out, { recursive: true })
for (const [name, size, k] of [
  ['icon-192.png', 192, 0.94],
  ['icon-512.png', 512, 0.94],
  ['icon-maskable-512.png', 512, 0.74],
  ['apple-touch-icon.png', 180, 0.86],
  ['favicon-32.png', 32, 1],
]) {
  const png = new Resvg(svg(k), { fitTo: { mode: 'width', value: size } }).render().asPng()
  writeFileSync(new URL(name, out), png)
}
// Android's status bar shows notifications' small icon as a white shape (only its transparency counts),
// so the push alerts get a solid white rooster silhouette on transparent (public/push-sw.js "badge").
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 4 56 56">
<defs><mask id="m"><rect x="0" y="0" width="64" height="64" fill="#fff"/><circle cx="43.6" cy="18.2" r="1.3" fill="#000"/></mask></defs><g mask="url(#m)"><g transform="translate(4.5 4) scale(.86)" fill="#fff" stroke="#fff" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
<path d="M24 36C14 30 10 18 14 8C16 18 20 24 26 28Z"/><path d="M24 38C12 36 6 26 6 16C10 26 16 30 26 32Z"/><path d="M25 40C14 42 6 36 4 28C10 34 18 36 26 35Z"/>
<path d="M22 34C22 26 30 24 36 26L40 18C40 14 44 12 47 13C50 14 51 17 50 20L47 24C49 30 48 38 42 43C36 48 26 47 23 42Z"/>
<path d="M42 13C41 9 44 8 45 10C45 7 48 7 48 10C49 8 52 9 50 13Z"/><path d="M50 16L56 18L50 20Z"/>
<path d="M33 46L32 54M32 54L29 56M32 54L35 56M38 45L39 54M39 54L36 56M39 54L42 56" fill="none" stroke-width="2.8"/>
</g></g></svg>`
writeFileSync(new URL('badge-96.png', out), new Resvg(badge, { fitTo: { mode: 'width', value: 96 } }).render().asPng())
console.log('icons drawn')
