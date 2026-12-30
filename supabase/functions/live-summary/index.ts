// A short, Claude-written read of the games in progress, shown above the leaderboard.
//
// Privacy: everything is read as the calling player, so the database's own rules decide what is
// visible, and only bets on games that have already kicked off are ever passed to the model.
// Cost: the text is stored per "state of the live bets" and reused until that state changes.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { logUsage } from './aiUsage.ts'
import Anthropic from 'npm:@anthropic-ai/sdk@1'
import { lastSettle, recapFacts, TAGS, type RBet, type RGame, type RRow } from './recapFacts.ts'

// ---- Chet the cashier: the voice of the live strip, the receipts and the name greetings.
type Heat = 'mild' | 'salty' | 'savage' | 'nofilter'
type ChetConf = { on: boolean; heat: Heat; caps: Record<string, string>; buster: string | null }
const HEATS: Heat[] = ['mild', 'salty', 'savage', 'nofilter']
const capHeat = (pool: Heat, cap?: string | null): Heat =>
  cap === 'mild' || cap === 'salty' || cap === 'savage' ? HEATS[Math.min(HEATS.indexOf(pool), HEATS.indexOf(cap))] : pool

async function chetConf(admin: ReturnType<typeof createClient>): Promise<ChetConf> {
  const [{ data: s }, { data: p }] = await Promise.all([
    admin.from('pool_settings').select('*').limit(1),
    admin.from('players').select('*'),
  ])
  const set = (s?.[0] ?? {}) as { chet_on?: boolean; chet_heat?: string; buster_on?: boolean }
  const heat: Heat = (['mild', 'savage', 'nofilter'] as string[]).includes(set.chet_heat ?? '') ? set.chet_heat as Heat : 'salty'
  const caps: Record<string, string> = {}
  for (const x of (p ?? []) as { display_name: string; chet_heat?: string | null }[]) {
    if ((x.chet_heat === 'mild' || x.chet_heat === 'salty' || x.chet_heat === 'savage') && HEATS.indexOf(x.chet_heat) < HEATS.indexOf(heat)) caps[x.display_name] = x.chet_heat
  }
  // Null while the Buster challenge is switched off: then nothing here mentions him or the raffle.
  const buster = set.buster_on === false ? null : ((p ?? []) as { id: string; bot_kind?: string | null }[]).find((x) => x.bot_kind === 'buster')?.id ?? null
  return { on: set.chet_on !== false, heat, caps, buster }
}

// ---- Buster: the house bot. Beat him (more money after the Super Bowl, or don't bust before he does)
// and you're entered in a raffle. Facts come from settled standings only, so nothing sealed leaks.
type BRow = { player_id: string; display_name: string; bankroll: number; disqualified: boolean; rank?: number | null }
function beatsBuster(r: BRow, b: BRow) {
  if (r.player_id === b.player_id || r.disqualified) return false
  const mine = Number(r.bankroll), his = Number(b.bankroll)
  if (mine > his) return true
  if (his > 0) return false
  if (mine > 0) return true
  return r.rank != null && b.rank != null && Number(r.rank) <= Number(b.rank)
}
function busterFacts(rows: BRow[], id: string | null) {
  const b = id ? rows.find((r) => r.player_id === id) : undefined
  if (!b) return {}
  const others = rows.filter((r) => r.player_id !== b.player_id && !r.disqualified)
  const his = Number(b.bankroll)
  // Before the first bet settles everyone, Buster included, sits at the same $200: nobody is ahead or behind (Ty, 2026-12-18).
  const allTied = others.every((r) => Number(r.bankroll) === his)
  if (allTied) return { buster: { name: b.display_name, bankroll: his, everyone_tied_with_him: true } }
  const ahead = others.filter((r) => beatsBuster(r, b)).sort((x, y) => Number(y.bankroll) - Number(x.bankroll))
  const tied = others.filter((r) => !beatsBuster(r, b) && Number(r.bankroll) === his)
  const behind = others.filter((r) => !beatsBuster(r, b) && Number(r.bankroll) !== his).sort((x, y) => Number(y.bankroll) - Number(x.bankroll))
  return {
    buster: {
      name: b.display_name,
      bankroll: his,
      busted: his <= 0,
      players_beating_him: ahead.length,
      players_tied_with_him: tied.length,
      players_behind_him: behind.length,
      beating_him: ahead.slice(0, 6).map((r) => ({ name: r.display_name, ahead_by: Number(r.bankroll) - his })),
      closest_behind_him: behind.slice(0, 3).map((r) => ({ name: r.display_name, behind_by: his - Number(r.bankroll) })),
    },
  }
}

/** Added to every prompt (live, recap, greetings) once Buster is in the pool. */
const BUSTER = `

Buster is the house bot. He plays by the same rules as everyone and bets to win. Anyone who finishes the Super Bowl
with more money than Buster, or doesn't bust before he does, is entered in the Beat Buster raffle for cash. Call it the raffle, never a drawing.
The buster fact says where he stands (from finished games only) and who is beating him. Work Buster in only when something
changed for him: someone passed him or fell behind him, he busted, or his own bet in the facts was big or decided things.
Otherwise leave him out; mentioning him in about every other strip or receipt is plenty. Treat him as the house's man: it's fine
to root against him, but use the "losing to a bot" jab at most once, and not every time.
Everyone, Buster included, starts at the same $200. If the buster fact says everyone_tied_with_him, no bet has settled yet:
nobody is ahead of him, behind him, beating him or chasing him, so don't say they are (bets on games in progress don't count
until the game is final). You can still dare them to get ahead of him. Players with the same bankroll as Buster are tied with
him, not behind him.
Never make up his reasoning, never say what he will bet next, and only mention bets that are in the facts.`

/** Added to each prompt when Chet is on. The caps go in the facts, so a change writes a new text. */
const chetVoice = (heat: Heat) => `

You are CHET, the cashier who runs the betting window in this pool, and the cage's resident bully: a smug, domineering
older-brother type fresh out of military school who runs the betting window like a drill sergeant. You bark orders, call players
by Chet's nicknames (below) or just their name, put on fake politeness right before you twist the knife, and act
like everyone owes you: you charge "fees", "fines" and the price of your silence, purely as a running bit (never real money).
Petty, gloating, always sure you're right, and you love it when someone loses. This is your own act: never quote or mention
any movie, TV show or actor. Never call anyone "pal", "buddy", "champ" or any other pet name.
Chet's nicknames, by heat (use only those at or below the heat allowed for that player): mild: "recruit", "rookie", "pilgrim",
"Little Man", "maggot", "cadet", "private", "greenhorn", "tenderfoot", "hotshot", "slick", "Sunshine", "Sweet Pea", "hoss".
salty adds "punk", "smartass", "butt wad", "knucklehead", "numbnuts", "meathead", "dipstick", "bonehead", "wiseass", "dingus",
"goober", "nimrod". savage adds "booze hound", "shitbird", "dirtbag", "scumbag", "degenerate", "deadbeat", "sad sack", "barfly",
"rummy", "dumbass". nofilter adds "Monkey Dick", "Donkey Dick", "wormy little shit", "dickweed", "ass clown", "shit stain",
"douche nozzle", "fart knocker", "turd burglar", "jackass", "twinkle-dick". ("Sunshine" and "Sweet Pea" are sarcastic
drill-sergeant names and are allowed.) Use one now and then, not in every line, and rotate through the whole list instead of
reaching for the same few; don't reuse a nickname that appears in your recent lines. At salty and above you may call a woman
"Lady" or "Nanny" instead, but only when roast_notes say that player is a woman; never guess from a name, and if you don't know,
stick to the others. Those two are the only gender-based words allowed. Write in Chet's voice; first person is fine ("I've folded his chair").
Heat level: ${heat}. mild = bossy drill-sergeant bluster, no real insults beyond "recruit". salty = sarcastic bully trash talk. savage = brutal roasts of their bets,
picks and place in the pool. nofilter = no filter: savage with the gloves off. Swear freely (fuck, shit, ass, damn, prick and the like) and be a real asshole: crude, merciless and gleeful about their losses, dumb picks and place in the pool. Even at nofilter: no slurs, nothing about race, ethnicity, religion, sexuality, gender, disability or health, nothing sexual about anyone, no threats, and leave families out of it. At every level, keep it about the pool and the betting, never about anyone's looks, job,
family, health, money in real life or anything else personal. Below nofilter, never mean-spirited and no swearing.
Players named in heat_caps get at most the heat shown for them, whatever the level above says.
KEEP IT FRESH: across all your lines together, use at most one nickname and at most one fee or fine, each only on the line that
earns it. Not every line needs a punchline or an insult at the end; let the facts carry most lines. Never call the robots
(names with a robot emoji) "test bots" or "test players".`

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Game = { id: number; away_team: string; home_team: string; kickoff: string; spread: number | null; total: number | null; status: string }
type Bet = { id: number; player_id: string; game_id: number; bet_type: 'spread' | 'total'; pick: 'home' | 'away' | 'over' | 'under'; amount: number }
type Standing = { player_id: string; display_name: string; bankroll: number; disqualified: boolean }

const SYSTEM = `You write the "Live storylines" blurb for a private NFL playoff betting pool among friends.
Each player started with a fictional $200 bankroll, bets pay even money, and the highest bankroll after the Super Bowl wins.
You are given the standings and every bet riding on the games currently in progress.

Write exactly 3 short sentences, one per line, each under 30 words, in plain text with no markdown, bullets or emoji.
Start each line with a punchy news-style headline for that sentence, then " :: ", then the sentence.
A headline is 2 to 5 words and at most 28 characters, in sentence case with no ending punctuation,
like "Kevin goes all in :: ..." or "Duel on the Bills spread :: ...". The headline follows the same rules as the sentence.
Always include these, using the worked-out facts as given (never redo the maths):
- If all_in is not empty, the first sentence names every player in it and says they are all in, with the amount.
- Name the biggest possible climber: who is in biggest_possible_climb, and the place they could reach if their bets hit.
- Name the biggest possible faller: who is in biggest_possible_fall, and the place they could drop to if their bets miss.
  If either is null, nobody can move that way, so say that instead of inventing a mover.
When someone is all in, put the climber and the faller together in one sentence so there is still room for a third.
Use any sentence left over for what else matters most: the biggest bets, or how players' bets interact (for example two players on opposite sides of the same line, or a leader who cannot be caught).
Keep it casual. Trash talk is encouraged: rib players about their bets, their place
in the standings and what happens to them if a pick goes wrong. Keep it about the pool, never personal.
Names that end in a robot emoji are robots, AI players filling out the table; the rest are the real friends in the pool.
Real players come first: write about a robot only when it's clearly the biggest story (the leader, a bust, an all-in, or a bet
far bigger than anyone else's), and never more than 2 lines about robots. When a fact lists a robot and a real player together,
name the real player. Write robot names exactly as given, emoji included.
If previous_strip is given, it's the version that was showing just before this one: never reuse its headlines or jokes. If a
story hasn't changed, tell it a new way or pick a different story.
Use only the facts provided. There are no live scores, so never say or imply how a game is going.
You know nothing about past seasons or earlier rounds, so never claim records, firsts or "pool history" (no "biggest bet ever", "most timid in pool history").
"All in" has a special meaning in this pool: say it for the players listed in all_in, and for nobody else.
Players with the same bankroll share a place: when tied_now is true, say "tied for 1st", never just "1st".
Games can be in the afternoon or at night, so never say "tonight" or "this morning".
A player with no live bets has no money at risk: if their place could slip, say their place is at risk, never that they have money to lose.
Hedging is against this pool's rules, so never say "hedge", "hedging" or anything that suggests a player is playing both sides.
A bet on the spread and a bet on the total are separate bets on different lines, even in the same game; never describe them as covering each other.
Use player names exactly as given, and write money like $75.`

const keyOf = (b: Bet) => `${b.game_id}:${b.bet_type}`
const signed = (n: number) => (n > 0 ? '+' : '') + n

function pickLabel(g: Game, b: Bet) {
  if (b.bet_type === 'total') return `${b.pick === 'over' ? 'over' : 'under'} ${Number(g.total)} total points`
  const team = b.pick === 'home' ? g.home_team : g.away_team
  return `${team} ${signed(b.pick === 'home' ? Number(g.spread) : -Number(g.spread))}`
}

/** Bankroll and rank for everyone if the given results happen. Ties share a rank. */
function standingsIn(active: Standing[], bets: Bet[], sc: Record<string, string>) {
  const bank = new Map(active.map((s) => [s.player_id, Number(s.bankroll)]))
  for (const b of bets) {
    const o = sc[keyOf(b)]
    if (o && bank.has(b.player_id)) bank.set(b.player_id, bank.get(b.player_id)! + (o === b.pick ? 1 : -1) * Number(b.amount))
  }
  const out = new Map<string, { rank: number; bank: number }>()
  for (const [id, mine] of bank) {
    let rank = 1
    for (const v of bank.values()) if (v > mine) rank++
    out.set(id, { rank, bank: mine })
  }
  return out
}

/** The facts the model writes from, worked out here so the text can't drift from the numbers. */
function buildFacts(rows: Standing[], games: Game[], bets: Bet[]) {
  const active = rows.filter((r) => !r.disqualified)
  const name = new Map(rows.map((r) => [r.player_id, r.display_name]))
  const game = new Map(games.map((g) => [g.id, g]))
  const now = standingsIn(active, bets, {})
  const range = new Map([...now].map(([id, v]) => [id, { best: v.rank, worst: v.rank }]))
  const keys = [...new Set(bets.map(keyOf))].sort().slice(0, 14)
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const sc: Record<string, string> = {}
    keys.forEach((k, i) => { sc[k] = (k.endsWith(':total') ? ['over', 'under'] : ['away', 'home'])[(mask >> i) & 1] })
    for (const [id, v] of standingsIn(active, bets, sc)) {
      const r = range.get(id)!
      if (v.rank < r.best) r.best = v.rank
      if (v.rank > r.worst) r.worst = v.rank
    }
  }
  const players = active
    .map((s) => {
      const mine = bets.filter((b) => b.player_id === s.player_id)
      const riding = mine.reduce((t, b) => t + Number(b.amount), 0)
      const n = now.get(s.player_id)!
      const r = range.get(s.player_id)!
      return { name: s.display_name, bank: n.bank, rank: n.rank, riding, count: mine.length, best: r.best, worst: r.worst }
    })
  const place = (rank: number) => ({ place: rank, tied: players.filter((p) => p.rank === rank).length > 1 })
  /** Everyone level on the biggest move in one direction, or null when nobody can move that way. */
  const movers = (size: (p: typeof players[number]) => number, describe: (p: typeof players[number]) => Record<string, unknown>) => {
    const most = Math.max(0, ...players.map(size))
    if (most === 0) return null
    return players.filter((p) => size(p) === most).sort((a, b) => b.riding - a.riding || a.name.localeCompare(b.name)).slice(0, 3).map(describe)
  }
  return {
    // Live bets that add up to the player's whole bankroll.
    all_in: players.filter((p) => p.count > 0 && p.riding >= p.bank)
      .map((p) => ({ name: p.name, amount_riding: p.riding, bankroll_if_all_bets_win: p.bank + p.riding })),
    // Only players with money riding can be movers "if their bets hit or miss".
    biggest_possible_climb: movers((p) => (p.count ? p.rank - p.best : 0), (p) => ({
      name: p.name, place_now: place(p.rank).place, tied_now: place(p.rank).tied, could_reach_place: p.best,
      places_gained: p.rank - p.best, bankroll_if_all_bets_win: p.bank + p.riding,
    })),
    biggest_possible_fall: movers((p) => (p.count ? p.worst - p.rank : 0), (p) => ({
      name: p.name, place_now: place(p.rank).place, tied_now: place(p.rank).tied, could_drop_to_place: p.worst,
      places_lost: p.worst - p.rank, bankroll_if_all_bets_lose: p.bank - p.riding,
    })),
    games_in_progress: games.map((g) => ({
      matchup: `${g.away_team} at ${g.home_team}`,
      spread: g.spread == null ? null : `${g.home_team} ${signed(Number(g.spread))}`,
      total: g.total == null ? null : Number(g.total),
    })),
    players: active
      .map((s) => {
        const mine = bets.filter((b) => b.player_id === s.player_id)
        const riding = mine.reduce((t, b) => t + Number(b.amount), 0)
        const n = now.get(s.player_id)!
        return {
          name: s.display_name,
          bankroll_now: n.bank,
          place_now: n.rank,
          tied_now: [...now.values()].filter((v) => v.rank === n.rank).length > 1,
          bankroll_if_all_bets_win: n.bank + riding,
          bankroll_if_all_bets_lose: n.bank - riding,
          best_possible_place: range.get(s.player_id)!.best,
          worst_possible_place: range.get(s.player_id)!.worst,
          live_bets: mine.map((b) => {
            const g = game.get(b.game_id)!
            return { game: `${g.away_team} at ${g.home_team}`, pick: pickLabel(g, b), amount: Number(b.amount) }
          }),
        }
      })
      .sort((a, b) => a.place_now - b.place_now || a.name.localeCompare(b.name)),
    opposite_sides: bets.flatMap((a) => bets
      .filter((b) => a.id < b.id && keyOf(a) === keyOf(b) && a.pick !== b.pick && a.player_id !== b.player_id)
      .map((b) => ({
        players: [name.get(a.player_id), name.get(b.player_id)],
        line: `${pickLabel(game.get(a.game_id)!, a)} vs ${pickLabel(game.get(b.game_id)!, b)}`,
        amounts: [Number(a.amount), Number(b.amount)],
      }))),
  }
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function write(facts: unknown, system = SYSTEM): Promise<string[]> {
  const client = new Anthropic() // reads the ANTHROPIC_API_KEY secret
  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low' },
    // If the model ever declines a request, the API retries it on a fallback model by itself.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: JSON.stringify(facts) }],
  })
  await logUsage('live', 'claude-opus-5-5', res as never)
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') throw new Error(`stopped: ${res.stop_reason}`)
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
  const lines = text.split('\n').map((l) => l.replace(/^[-*•\s]+/, '').trim()).filter(Boolean).slice(0, 3)
    .map((l) => { const [h, t] = splitLine(l); return h ? `${h} :: ${t}` : t })
  if (!lines.length) throw new Error('empty summary')
  return lines
}

/** "Headline :: sentence" into its two parts. Lines saved before headlines existed have none. */
function splitLine(l: string): [string | null, string] {
  const i = l.indexOf('::')
  if (i < 0) return [null, l.trim()]
  const h = l.slice(0, i).trim().replace(/[.:;,!]+$/, '')
  const t = l.slice(i + 2).trim()
  return t ? [h && h.length <= 40 ? h : null, t] : [null, h]
}

/** The page gets the sentences in `lines` (as before) and their headlines in `heads`. */
const reply = (saved: string[]) => {
  const parts = saved.map(splitLine)
  return { lines: parts.map((p) => p[1]), heads: parts.map((p) => p[0]) }
}

/** Made-up bets used only by the self-test below. */
const SAMPLE = {
  rows: [
    { player_id: 'a', display_name: 'Alex', bankroll: 260, disqualified: false },
    { player_id: 'b', display_name: 'Blake', bankroll: 210, disqualified: false },
    { player_id: 'c', display_name: 'Casey', bankroll: 180, disqualified: false },
  ] as Standing[],
  games: [{ id: 1, away_team: 'Bills', home_team: 'Chiefs', kickoff: '', spread: -2.5, total: 47.5, status: 'locked' }] as Game[],
  bets: [
    { id: 1, player_id: 'b', game_id: 1, bet_type: 'spread', pick: 'away', amount: 75 },
    { id: 2, player_id: 'a', game_id: 1, bet_type: 'spread', pick: 'home', amount: 20 },
    { id: 3, player_id: 'c', game_id: 1, bet_type: 'total', pick: 'over', amount: 50 },
  ] as Bet[],
}

/** Checks the Claude key end to end with made-up bets. It runs only for a one-time code that has
    been placed in the database by someone with database access, so the public can't trigger it. */
async function selfTest(code: string) {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: used } = await admin.from('live_summaries').delete().eq('sig', `selftest:${code}`)
    .gt('created_at', new Date(Date.now() - 600_000).toISOString()).select('sig')
  if (!used?.length) return json({ ok: false, reason: 'not_allowed' }, 403)
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ ok: false, reason: 'no_key' })
  try {
    return json({ ok: true, ...reply(await write(buildFacts(SAMPLE.rows, SAMPLE.games, SAMPLE.bets))) })
  } catch (e) {
    return json({ ok: false, reason: e instanceof Anthropic.APIError ? `Claude API error ${e.status}: ${e.message}` : String(e) })
  }
}

// ---- After-games recap (the "payout receipt" on Standings). Built only from finished, settled games,
// whose bets every player can see, so everyone gets the same text and it is written once per settle.
const RECAP = `You write the "cashier's receipt" recap for a private NFL playoff betting pool among friends.
Each player started with a fictional $200 bankroll, bets pay even money, and the highest bankroll after the Super Bowl wins.
You are given the games that just finished and every bet that settled on them, already worked out into facts.

Reply in plain text with no markdown, bullets or emoji, in exactly this shape:
- Line 1: "TITLE :: " then a punchy 2 to 6 word headline for the whole slate, at most 32 characters.
- Then 4 or 5 lines, each "TAG :: Headline :: sentence".
  TAG is one of: ${TAGS.join(', ')}.
  Headline is 2 to 5 words, at most 28 characters, sentence case, no ending punctuation.
  The sentence is under 28 words.
Pick the best stories: always include every player in busted (tag BUSTED) and the biggest winner (tag CASHED).
Then choose from: the biggest bets (WHALE), all-in bets (ALL IN), bad beats (BAD BEAT, a bet lost by 1.5 points or less),
hot hands (HOT HAND), ice cold players (ICE COLD), the biggest climb (CLIMBER) and fall (FALLER), and who leads now (LEADER).
Use each player at most twice. Never make up a story the facts don't support; skip a tag that has no facts.
Keep it casual. Trash talk is encouraged: rib players about their bets and their place,
but keep it about the pool, never personal.
Names that end in a robot emoji are robots, AI players filling out the table; the rest are the real friends in the pool.
Real players come first: write about a robot only when it's clearly the biggest story (the leader, a bust, an all-in, or a bet
far bigger than anyone else's), and never more than 2 lines about robots. When a fact lists a robot and a real player together,
name the real player. Write robot names exactly as given, emoji included.
If previous_receipts is given, those are the last receipts: never reuse their titles, openers, notes or jokes.
Use only the facts provided and never redo the maths. You know nothing about earlier rounds or past seasons,
so never claim records, firsts or "pool history".
Players with the same bankroll share a place: when tied is true, say "tied for 1st", never just "1st".
Hedging is against this pool's rules, so never say "hedge", "hedging" or anything that suggests a player played both sides.
Never say "tonight" or "this morning". Use player names exactly as given, and write money like $75.`

async function writeRecap(facts: unknown, system = RECAP): Promise<string[]> {
  const client = new Anthropic()
  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: JSON.stringify(facts) }],
  })
  await logUsage('recap', 'claude-opus-5-5', res as never)
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') throw new Error(`stopped: ${res.stop_reason}`)
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
  const lines = text.split('\n').map((l) => l.replace(/^[-*•\s]+/, '').trim()).filter((l) => l.includes('::'))
  const parsed = parseRecap(lines)
  if (!parsed.items.length) throw new Error('empty recap')
  return lines.slice(0, 9)
}

/** Saved lines into { title, items }. Anything that isn't a known tag line is dropped. */
function parseRecap(lines: string[]) {
  let title = ''
  let open = ''
  let note = ''
  const items: { tag: string; head: string; text: string }[] = []
  for (const l of lines) {
    const parts = l.split('::').map((x) => x.trim())
    if (parts[0].toUpperCase() === 'TITLE' && parts[1]) { title = parts[1].replace(/[.:;,]+$/, '').slice(0, 40); continue }
    if (parts[0].toUpperCase() === 'OPEN' && parts[1]) { open = parts.slice(1).join(' ').slice(0, 160); continue }
    if (parts[0].toUpperCase() === 'NOTE' && parts[1]) { note = parts.slice(1).join(' ').slice(0, 120); continue }
    const tag = parts[0].toUpperCase()
    if (parts.length >= 3 && TAGS.includes(tag) && parts[2]) items.push({ tag, head: parts[1].replace(/[.:;,!]+$/, '').slice(0, 40), text: parts.slice(2).join(' ') })
  }
  return { title, items: items.slice(0, 5), open, note }
}

async function recap(asUser: ReturnType<typeof createClient>, url: string) {
  const { data: standings, error } = await asUser.rpc('get_standings')
  if (error) return json({ recap: null, reason: 'error' })
  const rows = (standings ?? []) as RRow[]
  if (!rows.length) return json({ recap: null, reason: 'not_a_player' }, 403)
  const { data: g } = await asUser.from('games').select('id,away_team,home_team,kickoff,spread,total,status,away_score,home_score')
  const games = (g ?? []) as RGame[]
  const finals = games.filter((x) => x.status === 'final').map((x) => x.id)
  if (!finals.length) return json({ recap: null, reason: 'no_finals' })
  const { data: b } = await asUser.from('bets').select('id,player_id,game_id,bet_type,pick,amount,line,result,net,all_in').in('game_id', finals).order('id')
  const bets = (b ?? []) as RBet[]
  const batch = lastSettle(games, bets, Date.now())
  if (!batch.length) return json({ recap: null, reason: 'nothing_settled' })
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ recap: null, reason: 'no_key' })

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const chet = await chetConf(admin)
  const facts = { ...recapFacts(rows, batch, bets), ...busterFacts(rows, chet.buster), ...(chet.on ? { chet_heat: chet.heat, heat_caps: chet.caps } : {}) }
  const sig = 'recap:' + await sha256(JSON.stringify(facts))
  const { data: hit } = await admin.from('live_summaries').select('lines,created_at').eq('sig', sig).maybeSingle()
  if (hit?.lines) return json({ recap: parseRecap(hit.lines) })
  if (hit && Date.now() - new Date(hit.created_at).getTime() < 120_000) return json({ recap: null, reason: 'writing' })
  if (hit) await admin.from('live_summaries').delete().eq('sig', sig).is('lines', null)
  const { error: claimed } = await admin.from('live_summaries').insert({ sig })
  if (claimed) return json({ recap: null, reason: 'writing' })
  try {
    const { data: prev } = await admin.from('live_summaries').select('lines').like('sig', 'recap:%').not('lines', 'is', null)
      .order('created_at', { ascending: false }).limit(3)
    const previous_receipts = ((prev ?? []) as { lines: string[] }[]).map((r) => (r.lines ?? [])
      .filter((l) => /^(TITLE|OPEN|NOTE)\s*::/i.test(l)))
    const lines = await writeRecap({ ...facts, ...(previous_receipts.length ? { previous_receipts } : {}) }, (chet.on ? RECAP + chetVoice(chet.heat) + CHET_RECAP : RECAP)
      + (chet.buster ? BUSTER + '\nA Buster story goes under the closest tag (CLIMBER, FALLER, LEADER, CASHED, BUSTED...), or in OPEN or NOTE.' : ''))
    await admin.from('live_summaries').update({ lines }).eq('sig', sig)
    return json({ recap: parseRecap(lines) })
  } catch (e) {
    if (e instanceof Anthropic.APIError) console.error(`Claude API error ${e.status}: ${e.message}`)
    else console.error(String(e))
    return json({ recap: null, reason: 'ai_unavailable' })
  }
}

const CHET_RECAP = `
Also add, anywhere in your reply, two more lines in Chet's voice:
"OPEN :: " then one opening one-liner for the top of the receipt, under 20 words. Don't start it with "Line up", and make it
different from every OPEN in previous_receipts.
"NOTE :: " then a short handwritten note Chet scrawls at the bottom, under 14 words, aimed at one player from the stories, without a signature.`

// ---- Name greetings: one line per player, written once and saved. Kevin doesn't approve them (Ty's call).
const GREET = `You are CHET, the cashier who runs the betting window in a private NFL playoff betting pool among friends:
the cage's resident bully: a smug, domineering
older-brother type fresh out of military school who runs the betting window like a drill sergeant. You bark orders, call players
by Chet's nicknames (below) or just their name, put on fake politeness right before you twist the knife, and act
like everyone owes you: you charge "fees", "fines" and the price of your silence, purely as a running bit (never real money).
Petty, gloating, always sure you're right, and you love it when someone loses. This is your own act: never quote or mention
any movie, TV show or actor. Never call anyone "pal", "buddy", "champ" or any other pet name.
Chet's nicknames, by heat (use only those at or below the heat allowed for that player): mild: "recruit", "rookie", "pilgrim",
"Little Man", "maggot", "cadet", "private", "greenhorn", "tenderfoot", "hotshot", "slick", "Sunshine", "Sweet Pea", "hoss".
salty adds "punk", "smartass", "butt wad", "knucklehead", "numbnuts", "meathead", "dipstick", "bonehead", "wiseass", "dingus",
"goober", "nimrod". savage adds "booze hound", "shitbird", "dirtbag", "scumbag", "degenerate", "deadbeat", "sad sack", "barfly",
"rummy", "dumbass". nofilter adds "Monkey Dick", "Donkey Dick", "wormy little shit", "dickweed", "ass clown", "shit stain",
"douche nozzle", "fart knocker", "turd burglar", "jackass", "twinkle-dick". ("Sunshine" and "Sweet Pea" are sarcastic
drill-sergeant names and are allowed.) Use one now and then, not in every line, and rotate through the whole list instead of
reaching for the same few; don't reuse a nickname that appears in your recent lines. At salty and above you may call a woman
"Lady" or "Nanny" instead, but only when roast_notes say that player is a woman; never guess from a name, and if you don't know,
stick to the others. Those two are the only gender-based words allowed.
For each new player you are given, write ONE welcome line, under 25 words, at that player's heat level
(mild = bossy but good-natured, salty = sarcastic bully, savage = a brutal roast, nofilter = a brutal roast with swearing; still no slurs and nothing about race, religion, sexuality, gender, disability, health or family).
Greet them like a drill sergeant meeting a new recruit: lead with a joke on the name as a word (wordplay, a rhyme, a famous namesake),
then end with ONE of these, mixing them up across the batch: an order ("Sign here."), a "fee" for joining, a house rule, a backhanded
good-luck wish, or nothing at all. At most one line in four may predict their $200 dying by a certain round, and never with the
same round or wording twice. already_written lists earlier welcome lines: never reuse their jokes, namesakes or endings.
Never joke about anyone's looks, job, family, health, ethnicity, money in real life or anything else personal. Below nofilter, never mean-spirited and no swearing.
Each player started with a fictional $200 bankroll. You know nothing else about them.
Reply in plain text, one line per player, exactly "ID :: line", with no markdown or emoji.`

async function greet(asUser: ReturnType<typeof createClient>, url: string) {
  const { data: standings, error } = await asUser.rpc('get_standings')
  if (error || !(standings ?? []).length) return json({ ok: false, reason: 'not_a_player' }, 403)
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ ok: false, reason: 'no_key' })
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const chet = await chetConf(admin)
  if (!chet.on) return json({ ok: false, reason: 'chet_off' })
  const [{ data: p }, { data: g }] = await Promise.all([
    admin.from('players').select('*'),
    admin.from('chet_greetings').select('player_id,line').order('created_at', { ascending: false }),
  ])
  const have = new Set(((g ?? []) as { player_id: string }[]).map((x) => x.player_id))
  // Earlier lines, so a new batch doesn't reuse the same endings (Ty, 2026-12-20).
  const written = ((g ?? []) as { line?: string }[]).map((x) => x.line ?? '').filter(Boolean).slice(0, 40)
  const todo = ((p ?? []) as { id: string; display_name: string; chet_heat?: string | null; bot_kind?: string | null }[])
    .filter((x) => !have.has(x.id) && x.bot_kind !== 'buster').slice(0, 10)
  if (!todo.length) return json({ ok: true, written: 0 })
  // Claim them first so two visitors don't both pay for the same greetings.
  const claim = 'greet:' + todo.map((x) => x.id).sort().join(',')
  const { data: hit } = await admin.from('live_summaries').select('created_at').eq('sig', claim).maybeSingle()
  if (hit && Date.now() - new Date(hit.created_at).getTime() < 120_000) return json({ ok: false, reason: 'writing' })
  if (hit) await admin.from('live_summaries').delete().eq('sig', claim)
  const { error: claimed } = await admin.from('live_summaries').insert({ sig: claim })
  if (claimed) return json({ ok: false, reason: 'writing' })
  try {
    const list = todo.map((x, i) => ({ id: String(i + 1), name: x.display_name, heat: capHeat(chet.heat, x.chet_heat) }))
    const client = new Anthropic()
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: chet.buster ? GREET + '\nNow and then (about one line in five) dare them to beat Buster, the house bot: beat him and they are entered in the raffle for cash. Call it the raffle, never a drawing.' : GREET,
      messages: [{ role: 'user', content: JSON.stringify({ new_players: list, already_written: written }) }],
    })
    await logUsage('greet', 'claude-opus-5-5', res as never)
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') throw new Error(`stopped: ${res.stop_reason}`)
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    const rows = text.split('\n').map((l) => l.trim()).filter((l) => l.includes('::')).flatMap((l) => {
      const i = l.indexOf('::')
      const n = Number(l.slice(0, i).replace(/[^0-9]/g, ''))
      const who = list[n - 1]
      const line = l.slice(i + 2).trim().replace(/^"|"$/g, '')
      return who && line ? [{ player_id: todo[n - 1].id, line: line.slice(0, 220), heat: who.heat }] : []
    })
    if (rows.length) await admin.from('chet_greetings').upsert(rows, { onConflict: 'player_id', ignoreDuplicates: true })
    await admin.from('live_summaries').delete().eq('sig', claim)
    return json({ ok: true, written: rows.length })
  } catch (e) {
    if (e instanceof Anthropic.APIError) console.error(`Claude API error ${e.status}: ${e.message}`)
    else console.error(String(e))
    return json({ ok: false, reason: 'ai_unavailable' })
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const body = await req.json().catch(() => null)
    if (typeof body?.self_test === 'string') return await selfTest(body.self_test)
    const auth = req.headers.get('Authorization') ?? ''
    const url = Deno.env.get('SUPABASE_URL')!
    // Reads happen as the caller, so a non-player gets nothing back.
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
    if (body?.mode === 'recap') return await recap(asUser, url)
    if (body?.mode === 'greet') return await greet(asUser, url)
    const { data: standings, error } = await asUser.rpc('get_standings')
    if (error) return json({ lines: null, reason: 'error' })
    const rows = (standings ?? []) as Standing[]
    if (!rows.length) return json({ lines: null, reason: 'not_a_player' }, 403)

    const { data: g } = await asUser.from('games').select('id,away_team,home_team,kickoff,spread,total,status').in('status', ['open', 'locked'])
    const games = ((g ?? []) as Game[])
      .filter((x) => x.status === 'locked' || new Date(x.kickoff).getTime() <= Date.now())
      .sort((a, b) => a.id - b.id)
    if (!games.length) return json({ lines: null, reason: 'no_live_games' })
    const { data: b } = await asUser.from('bets').select('id,player_id,game_id,bet_type,pick,amount')
      .in('game_id', games.map((x) => x.id)).eq('result', 'pending').order('id')
    const bets = (b ?? []) as Bet[]
    if (!bets.length) return json({ lines: null, reason: 'no_live_bets' })
    if (!Deno.env.get('ANTHROPIC_API_KEY')) return json({ lines: null, reason: 'no_key' })

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const chet = await chetConf(admin)
    const facts = { ...buildFacts(rows, games, bets), ...busterFacts(rows, chet.buster), ...(chet.on ? { chet_heat: chet.heat, heat_caps: chet.caps } : {}) }
    const sig = await sha256(JSON.stringify(facts))

    const { data: hit } = await admin.from('live_summaries').select('lines,created_at').eq('sig', sig).maybeSingle()
    if (hit?.lines) return json(reply(hit.lines))
    // Someone else is already writing this one: let the page use its built-in summary and ask again shortly.
    if (hit && Date.now() - new Date(hit.created_at).getTime() < 120_000) return json({ lines: null, reason: 'writing' })
    if (hit) await admin.from('live_summaries').delete().eq('sig', sig).is('lines', null)
    const { error: claimed } = await admin.from('live_summaries').insert({ sig })
    if (claimed) return json({ lines: null, reason: 'writing' })

    try {
      // The strip showing just before this one, so a rewrite doesn't repeat its headlines (Ty, 2026-12-20). Not part of the sig.
      const { data: prev } = await admin.from('live_summaries').select('sig,lines').not('lines', 'is', null)
        .gt('created_at', new Date(Date.now() - 12 * 3600_000).toISOString()).order('created_at', { ascending: false }).limit(10)
      const last = ((prev ?? []) as { sig: string; lines: string[] }[]).find((r) => !/^(recap|greet|selftest):/.test(r.sig))
      const lines = await write({ ...facts, ...(last ? { previous_strip: last.lines } : {}) }, (chet.on ? SYSTEM + chetVoice(chet.heat) : SYSTEM) + (chet.buster ? BUSTER : ''))
      await admin.from('live_summaries').update({ lines }).eq('sig', sig)
      // Keep the table small.
      await admin.from('live_summaries').delete().lt('created_at', new Date(Date.now() - 7 * 86_400_000).toISOString())
      return json(reply(lines))
    } catch (e) {
      // The empty row stays for two minutes, so a failing key isn't retried on every page view.
      if (e instanceof Anthropic.AuthenticationError) console.error('Claude API key was rejected')
      else if (e instanceof Anthropic.RateLimitError) console.error('Claude API rate limit reached')
      else if (e instanceof Anthropic.APIError) console.error(`Claude API error ${e.status}: ${e.message}`)
      else console.error(String(e))
      return json({ lines: null, reason: 'ai_unavailable' })
    }
  } catch (e) {
    console.error(String(e))
    return json({ lines: null, reason: 'error' })
  }
})
