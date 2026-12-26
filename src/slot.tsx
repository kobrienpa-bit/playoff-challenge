/* Dollar amounts that spin like slot machine reels when they first show up, then land on the real number.
   Each digit is its own reel; the reels stop one after another, left to right. Other characters ($ , -) stay put.
   Screen readers get the plain amount. With "reduce motion" turned on, the number just appears. */
import './slot.css'

const SPINS = 2 // full 0-9 turns before a reel settles on its digit

export function Roll({ text }: { text: string }) {
  let reel = 0
  return (
    <span className="roll" aria-label={text} key={text}>
      {[...text].map((ch, i) => {
        if (ch < '0' || ch > '9') return <span key={i} className="roll-ch" aria-hidden="true">{ch}</span>
        const d = Number(ch)
        const n = reel++
        const stop = SPINS * 10 + d
        return (
          <span key={i} className="roll-reel" aria-hidden="true">
            <span className="roll-size">{ch}</span>
            <span className="roll-col" style={{ ['--to' as string]: `${-stop}em`, animationDuration: `${0.9 + n * 0.22}s` }}>
              {Array.from({ length: stop + 1 }, (_, k) => <span key={k}>{k % 10}</span>)}
            </span>
          </span>
        )
      })}
    </span>
  )
}
