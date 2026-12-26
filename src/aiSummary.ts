/* The Claude-written version of the live summary. The text is produced and saved on the server
   (see supabase/functions/live-summary); this only asks for it. Returns null until it arrives, or
   if it is unavailable, and the page shows its built-in summary instead. */
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

type Reply = { lines: string[] | null; heads?: (string | null)[]; reason?: string }
export type Written = { head: string | null; text: string }

/** `stateKey` changes whenever the live bets change, which is when a new summary may exist. */
export function useAiSummary(stateKey: string): { lines: Written[] | null; waiting: boolean } {
  const [got, setGot] = useState<{ key: string; lines: Written[] } | null>(null)
  // Briefly wait for Claude's version before showing the built-in one, so the card doesn't swap text in front of you.
  const [gaveUp, setGaveUp] = useState<string | null>(null)

  useEffect(() => {
    if (!stateKey) return
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async (triesLeft: number) => {
      try {
        const res = await supabase.functions?.invoke('live-summary')
        const reply = res?.data as Reply | null | undefined
        if (stop) return
        if (Array.isArray(reply?.lines) && reply.lines.length) setGot({ key: stateKey, lines: reply.lines.map((t, i) => ({ text: String(t), head: reply.heads?.[i] ? String(reply.heads[i]) : null })) })
        // Another visitor's request is writing it right now: look again shortly.
        else if (reply?.reason === 'writing' && triesLeft > 0) timer = setTimeout(() => ask(triesLeft - 1), 12_000)
        if (!reply?.lines) setGaveUp(stateKey)
      } catch { setGaveUp(stateKey) /* keep the built-in summary */ }
    }
    ask(3)
    const patience = setTimeout(() => setGaveUp(stateKey), 2500)
    return () => { stop = true; clearTimeout(timer); clearTimeout(patience) }
  }, [stateKey])

  const lines = got && got.key === stateKey ? got.lines : null
  return { lines, waiting: !lines && Boolean(stateKey) && gaveUp !== stateKey }
}
