/* Chet the cashier: settings, the canned line bank and small helpers.
   Claude writes Chet's live strip, receipts and name greetings on the server (live-summary);
   everything here is the instant, free, canned side. */
import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export type Heat = 'mild' | 'salty' | 'savage' | 'nofilter'
const ORDER: Heat[] = ['mild', 'salty', 'savage', 'nofilter']

/** The pool's heat, capped by a player's own setting (Kevin can hold someone at Mild, Salty or Savage). */
export function capHeat(pool: Heat, cap: string | null | undefined): Heat {
  if (cap !== 'mild' && cap !== 'salty' && cap !== 'savage') return pool
  return ORDER[Math.min(ORDER.indexOf(pool), ORDER.indexOf(cap))]
}

export type Chet = {
  on: boolean
  heat: Heat
  /** The heat for lines aimed at the signed-in player. */
  mine: Heat
  greetings: Map<string, string>
  joined: Map<string, string>
}

const asHeat = (h: unknown): Heat => (h === 'mild' || h === 'savage' || h === 'nofilter' ? h : 'salty')

/** Chet's settings, the signed-in player's heat and everyone's saved greeting. Asks Claude for missing greetings once a visit. */
export function useChet(meId: string, version: number, playerIds: string): Chet {
  const [c, setC] = useState<Chet>({ on: true, heat: 'salty', mine: 'salty', greetings: new Map(), joined: new Map() })
  useEffect(() => {
    let stop = false
    const load = async () => {
      const [s, p, g] = await Promise.all([
        supabase.from('pool_settings').select('*').limit(1),
        supabase.from('players').select('*'),
        supabase.from('chet_greetings').select('player_id,line'),
      ])
      if (stop) return
      const set = (s.data?.[0] ?? {}) as { chet_on?: boolean; chet_heat?: string; buster_on?: boolean }
      const heat = asHeat(set.chet_heat)
      const players = (p.data ?? []) as { id: string; chet_heat?: string | null; created_at?: string }[]
      const me = players.find((x) => x.id === meId)
      const saved = new Map(((g.data ?? []) as { player_id: string; line: string }[]).map((x) => [x.player_id, x.line]))
      // With the Buster challenge off, a saved greeting that dares someone to beat him gives way to a stock one.
      const greetings = set.buster_on === false ? new Map([...saved].filter(([, l]) => !/buster/i.test(l))) : saved
      setC({ on: set.chet_on !== false, heat, mine: capHeat(heat, me?.chet_heat), greetings, joined: new Map(players.map((x) => [x.id, x.created_at ?? ''])) })
      return { on: set.chet_on !== false, missing: !g.error && players.some((x) => !saved.has(x.id)) }
    }
    load().then(async (r) => {
      if (!r?.on || !r.missing) return
      const key = 'chetGreet:' + playerIds
      try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1') } catch { /* private mode */ }
      try { await supabase.functions?.invoke('live-summary', { body: { mode: 'greet' } }) } catch { return }
      if (!stop) load()
    })
    return () => { stop = true }
  }, [meId, version, playerIds])
  return c
}

/** The same line all day for the same moment, a different one tomorrow. */
export function pick(list: string[], seed: string): string {
  let h = 0
  const s = seed + new Date().toDateString()
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return list[Math.abs(h) % list.length]
}
export const fill = (s: string, name: string) => s.replace(/\{name\}/g, name)

type Bank = Record<Heat, string[]>

/** Canned lines by heat. {name} is the player's name. */
export const LINES: Record<string, Bank> = {
  // The folded stub while nothing is happening.
  idle: {
    mild: ['CAGE OPEN. FALL IN, RECRUITS.', 'LINES COMING SOON. AT EASE.', 'CHET IS COUNTING. NO TALKING IN LINE.'],
    salty: ['CAGE OPEN. SINGLE FILE. EXACT CHANGE.', "LINES NOT POSTED. KEVIN'S ON IT. ALLEGEDLY.", 'NO GAMES. LOITERING FEE: $5, BUTT WAD.'],
    savage: ['CAGE OPEN. YOUR MONEY ALREADY LOOKS SCARED, PUNK.', "LINES NOT POSTED. KEVIN'S ON IT. SLOWLY. LIKE YOU.", 'NO GAMES YET. ENJOY YOUR $200 WHILE CHET LETS YOU.'],
    nofilter: ['CAGE OPEN. YOUR MONEY IS ALREADY SHITTING ITSELF.', "NO LINES YET. KEVIN'S ON IT. HE'S SLOW AS HELL.", 'NO GAMES. QUIT STARING AT MY CAGE, DUMBASS.'],
  },
  // Public, betting window open. Never about who has or hasn't bet.
  open: {
    mild: ['Attention, recruits. Lines are posted. You will bet, and you will like it.', "Window's open. Form a line, pilgrim. A straight one.", "Lines are up. Clock's ticking, recruit. So is my patience.", 'Window open. Pick a side and stand up straight while you do it.'],
    salty: ["Window's open. Single file, exact change, and nobody cries at my counter.", 'Some of you are "doing research." That\'s called Googling, rookie.', 'Lines are posted. Overthinking it is free. Losing costs extra.', "Window's open, punk. Bet like you mean it or step aside."],
    savage: ["Window's open, recruits. Bet now so you have longer to regret it.", 'Some of you are "doing research." The research says you lose. That info costs ten bucks.', "Lines are up. The house is hungry. Feed it.", "Window's open. Bring money and leave the excuses at the door."],
    nofilter: ["Window's open. Get your sorry asses in line and bet.", 'Some of you are "doing research." Bullshit. You\'re guessing like the rest of these clowns.', 'Lines are up. Quit refreshing and put your damn money down.', "Window's open. Bet now or shut the hell up later."],
  },
  // Private: you still owe the round minimum.
  nag: {
    mild: ["Recruit. You still owe this round's minimum. Fix it.", "Minimum's due. Don't make me come out from behind this cage.", "Minimum's due. I can wait. Your bankroll can't.", 'Round minimum, recruit. It is not optional. Neither am I.'],
    salty: ["You haven't covered the minimum, rookie. Skip it and I take it anyway. Plus a paperwork fee.", 'Minimum still due, butt wad. Your bankroll is just sitting there. So are you. Move.', "Minimum's due, smartass. The clock doesn't care about your feelings.", 'Still short on the minimum. Pick something. Anything. Today.'],
    savage: ["Minimum's due, recruit. Drop and give me twenty. Dollars.", "You still owe the minimum, punk. Skip it and I take it anyway. I'd pick better than you.", "Minimum's due. Sitting it out isn't strategy, it's a donation.", "Still owe the minimum, booze hound. Put the drink down and pick a side."],
    nofilter: ["Minimum's still due, genius. Skip it and I'll take the damn money myself.", 'You still owe the minimum. Quit jerking around and bet, Donkey Dick.', "Minimum's due. Pick a damn team, it's not brain surgery.", "Still haven't covered the minimum? Damn. Bet or get the hell out of line."],
  },
  // Private: you busted.
  busted: {
    mild: ["You're out, Little Man. Dismissed. You can still watch from the bleachers.", "That's taps for you, recruit. Grab a seat in the bleachers.", 'Bankroll\'s gone. Your mouth still works. Use it to cheer.'],
    salty: ["You're busted. Turn in your stool. Watching is free. Heckling costs extra.", "Zero dollars. Even the robots feel bad, and they don't feel anything.", "You're out, smartass. Heckling's still open. It's the only window you can afford."],
    savage: ["You're busted. Clean out your locker. The stool stays. It's mine now.", "Busted. I'd salute, but I only salute money.", "Locker's empty, booze hound. Leave the stool, take the shame."],
    nofilter: ["You're busted. Get the hell off my stool. You can still heckle, you wormy little shit. It's the only thing you're good at.", 'Busted flat. Sit your broke ass down and watch the grown-ups.', "Zero. Zilch. I've seen more money in a parking meter, Monkey Dick."],
  },
  // Greeting when Claude hasn't written one (or Chet can't reach Claude).
  welcome: {
    mild: ['Welcome aboard, {name}. Rule one: Chet is always right. There is no rule two.', '{name}, reporting for duty. Sign here, stand there, bet when I say.', 'At ease, {name}. Your $200 is in my care now. Mostly.'],
    salty: ['{name}. Pull up a stool, recruit. Stool rental is five bucks.', 'Look what the cat dragged to my window. {name}. Sign the waiver.', '{name}, huh? House rule: no crying at the counter.'],
    savage: ["Well, look who crawled up to my window. {name}. I'll start a tab for the losses.", '{name}. Fresh meat. The house loves fresh meat.', "Welcome, {name}. Leave your dignity at the door, I'll hold it."],
    nofilter: ["Oh hell, {name}'s here. I'll start a tab for the losses, punk. A big one.", '{name}. Great. Another wallet with legs.', "{name} showed up. Sign here and try not to embarrass yourself."],
  },
  // Top of the receipt when Claude's version has no opener.
  open_receipt: {
    mild: ['Settled. At ease, recruits. Some of you did fine.', 'Books are closed. Stand up straight while I read them.', "Final count's in. Some of you can stop sweating."],
    salty: ['Settled. Some of you are richer. Most of you owe me a counting fee.', 'Window closed. I counted it slow so you\'d suffer longer.', "Receipts are in, punks. Read 'em and weep, mostly weep."],
    savage: ['Settled. I counted it twice. It got worse both times, punks.', 'Tallied. The house thanks you for your generous donations.', 'Settled. A few of you got paid. The rest of you paid me.'],
    nofilter: ['Settled. I counted it twice. Still a goddamn bloodbath.', 'Settled. Grab a mop, it got ugly in here.', "Counted. Somebody check on the losers, I'm not doing it."],
  },
  // Buster, the house bot. Settled standings only, never his bets on games that haven't started.
  buster: {
    mild: ["That's Buster. He works for the house. Beat him and you're in the raffle.", 'Buster plays by the same rules you do. He just follows orders better.', 'Finish ahead of Buster and you earn a ticket in the raffle. Simple orders.'],
    salty: ["Buster's a bot. If he beats you, I'm framing it and charging admission.", "Beat Buster and you're in the raffle. Lose to him and you're in my stories.", "Buster doesn't blink. Try not to blink first, rookie."],
    savage: ['Losing to a bot is a choice, recruit. Buster hopes you make it.', "Buster doesn't sweat, doesn't drink, doesn't chase. Already better than half of you booze hounds.", 'Buster wears pinstripes to a betting pool. Beat him anyway.'],
    nofilter: ["Losing to a bot? That's some embarrassing shit. Buster's counting on it.", "Buster's a goddamn spreadsheet and he's still a better gambler than you sorry bastards.", 'Buster in a pinstripe suit, smug as hell. Go knock him off his stool.'],
  },
  note: {
    mild: ['Dismissed. See you at the next window. -- Chet', 'Window reopens soon. Bring your A game, recruit. -- Chet', 'Dismissed. Try to win one next time. -- Chet'],
    salty: ['Come again. You will. Bring exact change. -- Chet', 'Thanks for playing. Your money says hi from my drawer. -- Chet', 'See you at the window. Bring cash and lower expectations. -- Chet'],
    savage: ["Same time next game. Bring more money. You'll need it, punk. -- Chet", "Same time next game. I'll keep your seat warm. And your money. -- Chet", 'Come back soon. The house misses you already. -- Chet'],
    nofilter: ["Same time next game. Bring more money, Monkey Dick. -- Chet", 'Next game, same shit. Bring more money. -- Chet', "Don't let the cage door hit your broke ass. -- Chet"],
  },
}

export const line = (key: keyof typeof LINES, heat: Heat, seed = '') => pick(LINES[key][heat], key + seed)
