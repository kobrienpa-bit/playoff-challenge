/* In-browser stand-in for Supabase, used only for the clickable demo build (VITE_DEMO=1).
   Data lives in memory and resets on reload. The real rules live in the database. */
import type { Bet, Game, Player, Round } from './types'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const H = 3600_000
const now = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()

const ids = { kevin: 'p-kevin', ty: 'p-ty', brian: 'p-brian', dave: 'p-dave', rachelle: 'p-rachelle', mike: 'p-mike', buster: 'p-buster' }
let me = ids.kevin
const listeners: ((e: string, s: unknown) => void)[] = []

const db: Record<string, Row[]> = {
  pool_settings: [{ id: true, pay_nag_locked: false, pool_name: 'NFL Playoff Challenge', starting_bankroll: 200, entry_fee: 40, payment_note: '', buster_on: true, chat_buster: 'sometimes' }],
  invites: [{ email: 'newguy@example.com', first_name: 'Pat', last_name: 'Example', moniker: null, display_name: 'Pat Example', is_admin: false }],
  player_names: [
    { player_id: ids.kevin, first_name: 'Kevin', last_name: 'Sample', moniker: 'Kevin' },
    { player_id: ids.ty, first_name: 'Ty', last_name: 'Sample', moniker: 'Ty' },
  ],
  players: [
    { id: ids.kevin, display_name: 'Kevin', is_admin: true, disqualified: false, paid: true },
    { id: ids.ty, display_name: 'Ty', is_admin: false, disqualified: false, paid: true },
    { id: ids.brian, display_name: 'Alex', is_admin: false, disqualified: false, paid: true },
    { id: ids.dave, display_name: 'Sam', is_admin: false, disqualified: false, paid: false },
    { id: ids.rachelle, display_name: 'Robin', is_admin: false, disqualified: false, paid: true },
    { id: ids.mike, display_name: 'Mike', is_admin: false, disqualified: false, paid: true },
    { id: ids.buster, display_name: 'Buster', is_admin: false, disqualified: false, paid: true, is_bot: true, bot_kind: 'buster' },
  ] satisfies Player[],
  rounds: [
    { id: 1, name: 'Wild Card Round', sort_order: 1, min_bet: 10, missed_penalty: 25, disqualify_on_miss: false },
    { id: 2, name: 'Divisional Round', sort_order: 2, min_bet: 10, missed_penalty: 50, disqualify_on_miss: false },
    { id: 3, name: 'Conference Championships', sort_order: 3, min_bet: 25, missed_penalty: 100, disqualify_on_miss: false },
    { id: 4, name: 'Super Bowl', sort_order: 4, min_bet: 25, missed_penalty: 0, disqualify_on_miss: true },
  ] satisfies Round[],
  games: [
    g(1, 1, 'Team A', 'Team B', now - 26 * H, -3, 44.5, 'final', 20, 24),
    g(2, 1, 'Team C', 'Team D', now - 22 * H, -6.5, 41, 'final', 17, 21),
    g(3, 1, 'Team E', 'Team F', now - 1 * H, -2.5, 47.5, 'open', null, null),
    g(4, 1, 'Team G', 'Team H', now + 3 * H, -7, 43, 'open', null, null),
    g(5, 1, 'Team I', 'Team J', now + 27 * H, 1.5, 49, 'open', null, null),
    g(6, 1, 'Team K', 'Team L', now + 30 * H, -4, 45.5, 'draft', null, null),
  ] satisfies Game[],
  bets: [],
  adjustments: [],
  announcements: [{ id: 1, body: 'Wild Card lines are out. Bets close at each kickoff. Good luck!', created_at: iso(now - 30 * H) }],
}
function g(id: number, round_id: number, away_team: string, home_team: string, k: number, spread: number, total: number,
  status: Game['status'], away_score: number | null, home_score: number | null): Game {
  return { id, round_id, away_team, home_team, kickoff: iso(k), spread, total, status, away_score, home_score }
}
let seq = 100
const seedBet = (player_id: string, game_id: number, bet_type: Bet['bet_type'], pick: Bet['pick'], amount: number, minsAgo: number) => {
  const gm = db.games.find((x) => x.id === game_id)!
  const line = bet_type === 'total' ? gm.total : pick === 'home' ? gm.spread : -gm.spread
  db.bets.push({ id: ++seq, player_id, game_id, bet_type, pick, amount, line, result: 'pending', net: 0, entered_by: null, created_at: iso(now - minsAgo * 60000) })
}
seedBet(ids.ty, 1, 'spread', 'home', 50, 2000); seedBet(ids.ty, 2, 'total', 'over', 40, 1900)
seedBet(ids.brian, 1, 'spread', 'away', 100, 1950); seedBet(ids.dave, 2, 'spread', 'away', 25, 1700)
seedBet(ids.rachelle, 1, 'total', 'under', 60, 1800); seedBet(ids.rachelle, 2, 'spread', 'home', 30, 1750)
seedBet(ids.mike, 2, 'spread', 'home', 10, 1600); seedBet(ids.kevin, 1, 'spread', 'home', 20, 1650)
seedBet(ids.brian, 3, 'spread', 'home', 40, 200); seedBet(ids.ty, 3, 'total', 'over', 30, 120); seedBet(ids.mike, 3, 'spread', 'away', 75, 90)
seedBet(ids.rachelle, 4, 'spread', 'away', 50, 60)
settle(1); settle(2)

function settle(gameId: number) {
  const gm = db.games.find((x) => x.id === gameId)!
  for (const b of db.bets.filter((x) => x.game_id === gameId && x.result !== 'void')) {
    const edge = b.bet_type === 'spread'
      ? (b.pick === 'home' ? gm.home_score - gm.away_score : gm.away_score - gm.home_score) + Number(b.line)
      : b.pick === 'over' ? gm.home_score + gm.away_score - b.line : b.line - (gm.home_score + gm.away_score)
    b.result = edge > 0 ? 'win' : edge < 0 ? 'loss' : 'push'
    b.net = b.result === 'win' ? b.amount : b.result === 'loss' ? -b.amount : 0
  }
}
const busterOn = () => db.pool_settings[0].buster_on
const isAdmin = () => db.players.find((p) => p.id === me)?.is_admin
const gameOpen = (gm: Row) => gm.status === 'open' && Date.now() < new Date(gm.kickoff).getTime()
const settled = (pid: string) => 200 + db.bets.filter((b) => b.player_id === pid && b.result !== 'pending').reduce((s, b) => s + b.net, 0)
  + db.adjustments.filter((a) => a.player_id === pid).reduce((s, a) => s + Number(a.amount), 0)
const pending = (pid: string) => db.bets.filter((b) => b.player_id === pid && b.result === 'pending').reduce((s, b) => s + b.amount, 0)

/** What the signed-in demo user is allowed to see, mirroring the database's security rules. */
function visible(table: string): Row[] {
  // Buster is hidden while his challenge is switched off.
  const gone = (r: Row) => !busterOn() && (table === 'players' ? r.id : r.player_id) === ids.buster
  const rows = (db[table] ?? []).filter((r) => !gone(r))
  if (isAdmin()) return rows
  if (table === 'invites') return []
  if (table === 'player_names') return rows.filter((n) => n.player_id === me)
  if (table === 'games') return rows.filter((x) => x.status !== 'draft')
  if (table === 'bets') return rows.filter((b) => {
    const gm = db.games.find((x) => x.id === b.game_id)!
    return b.player_id === me || gm.status === 'locked' || gm.status === 'final' || Date.now() >= new Date(gm.kickoff).getTime()
  })
  return rows
}

const fail = (message: string) => ({ data: null, error: { message } })

function placeBet(pid: string, gameId: number, type: string, pick: string, amount: number, late: boolean, by: string | null) {
  const pl = db.players.find((p) => p.id === pid)
  if (!pl) return fail('You are not in the pool yet.')
  if (pl.disqualified) return fail('This player has been disqualified.')
  const gm = db.games.find((x) => x.id === gameId)
  if (!gm || gm.status === 'draft') return fail('That game is not available.')
  if (!late && !gameOpen(gm)) return fail(`Betting is closed for ${gm.away_team} at ${gm.home_team}.`)
  const r = db.rounds.find((x) => x.id === gm.round_id)!
  if (db.bets.some((b) => b.player_id === pid && b.game_id === gameId && b.bet_type === type && b.pick !== pick && b.result !== 'void'))
    return fail('No hedging: you already have the other side of this line.')
  const avail = settled(pid) - pending(pid)
  if (avail <= 0) return fail('You have no money left to bet.')
  if (amount > avail) return fail(`You only have $${avail.toFixed(2)} available.`)
  const roundBets = (p: string) => db.bets.filter((b) => b.player_id === p && b.result !== 'void' && db.games.find((x) => x.id === b.game_id)!.round_id === r.id)
  const need = Math.max(r.min_bet - roundBets(pid).reduce((s, b) => s + b.amount, 0), 0)
  let allIn = false
  if (need > 0 && avail < need) {
    if (amount !== avail) return fail(`You have less than the $${r.min_bet} round minimum, so you must bet everything you have left ($${avail.toFixed(2)}).`)
    allIn = true
  } else if (need > 0 && amount < need && !db.games.some((x) => x.round_id === r.id && x.id !== gameId && gameOpen(x)))
    return fail(`This is the last game you can bet on in the ${r.name}. Your bets this round need to add up to at least $${r.min_bet}, so bet at least $${need} here.`)
  const line = type === 'total' ? gm.total : pick === 'home' ? gm.spread : -gm.spread
  const b = { id: ++seq, player_id: pid, game_id: gameId, bet_type: type, pick, amount, line, result: 'pending', net: 0, all_in: allIn, entered_by: by, created_at: iso(Date.now()) }
  // Like the real database: the same side at the same line adds to the bet already there.
  const same = db.bets.find((x) => x.player_id === pid && x.game_id === gameId && x.bet_type === type && x.pick === pick && Number(x.line) === Number(line) && x.result === 'pending')
  if (same) { same.amount = Number(same.amount) + amount; return { data: same, error: null } }
  db.bets.push(b)
  return { data: b, error: null }
}

const showName = (n: Row) => {
  const p = db.players.find((x) => x.id === n.player_id)!
  p.display_name = n.moniker || [n.first_name, n.last_name?.charAt(0)].filter(Boolean).join(' ')
  return p.display_name
}

/** Like the database: moving a posted line cancels the bets on it and announces the change. */
function moveLines(old: Row, gm: Row) {
  if (old.status !== 'open' || !gameOpen(gm)) return
  const moved = [['spread', 'spread'], ['total', 'over/under']].filter(([k]) => old[k] !== null && old[k] !== gm[k])
  if (!moved.length) return
  const id = ++seq
  db.bets.filter((b) => b.game_id === gm.id && b.result === 'pending' && moved.some(([k]) => k === b.bet_type))
    .forEach((b) => Object.assign(b, { result: 'void', net: 0, line_move_id: id }))
  db.announcements.push({ id, created_at: iso(Date.now()), body: `Line change: ${gm.away_team} at ${gm.home_team}. Any bets already placed on the ${moved.map(([, n]) => n).join(' or the ')} are cancelled and the money is back in your bankroll.` })
}

// Payouts, like get_payouts and friends in the database.
const payouts: Row = { split: { first: 65, second: 15, third: 10, fourth: 5, raffle: 5 }, locked_pot: null, locked_paid: null, raffle_winner: null, raffle_at: null, raffle_by_hand: false, sent: [] }
const poolOver = () => { const last = db.games.filter((x) => x.round_id === 4); return last.length > 0 && last.every((x) => x.status === 'final') }
const paidCount = () => db.players.filter((p) => p.paid && p.bot_kind !== 'buster').length + db.invites.filter((i) => i.paid && !i.player_id).length

const rpcs: Record<string, (a: Row) => { data: unknown; error: unknown }> = {
  real_name(a) {
    const n = db.player_names.find((x) => x.player_id === a.p_player)
    return { data: n ? [n.first_name, n.last_name].filter(Boolean).join(' ') || null : null, error: null }
  },
  set_moniker(a) {
    const n = db.player_names.find((x) => x.player_id === me)
    if (db.players.some((p) => p.id !== me && p.display_name.toLowerCase() === a.p_moniker.toLowerCase())) return fail(`Someone in the pool already goes by ${a.p_moniker}. Pick another moniker.`)
    if (!n && !a.p_moniker) return fail('Kevin hasn\'t entered your real name yet, so keep a moniker for now.')
    const row = n ?? { player_id: me, first_name: null, last_name: null }
    row.moniker = a.p_moniker || null
    if (!n) db.player_names.push(row)
    return { data: showName(row), error: null }
  },
  // The demo only flips the flag; the real database is what hides the bets.
  set_bets_block(a) {
    const p = db.players.find((x) => x.id === a.p_player)
    if (!p || !p.is_admin || p.id === me) return { data: null, error: { message: 'You can\'t block or unblock yourself. Another commissioner has to do it.' } }
    p.bets_blocked = a.p_blocked; p.bets_blocked_by = a.p_blocked ? me : null
    return { data: null, error: null }
  },
  get_standings: () => {
    const rows = visible('players').map((p) => {
      const mine = db.bets.filter((b) => b.player_id === p.id)
      const c = (r: string) => mine.filter((b) => b.result === r).length
      return { player_id: p.id, display_name: p.display_name, disqualified: p.disqualified, bankroll: settled(p.id), pending: pending(p.id),
        bets_open: c('pending'), record: `${c('win')}-${c('loss')}${c('push') ? '-' + c('push') : ''}`, rank: null as number | null }
    }).sort((a, b) => Number(a.disqualified) - Number(b.disqualified) || b.bankroll - a.bankroll || a.display_name.localeCompare(b.display_name))
    rows.forEach((r, i) => { r.rank = r.disqualified ? null : i > 0 && rows[i - 1].bankroll === r.bankroll && !rows[i - 1].disqualified ? rows[i - 1].rank : i + 1 })
    return { data: rows, error: null }
  },
  get_payouts: () => ({ error: null, data: !payouts.split && !isAdmin() ? null : {
    split: payouts.split, fee: 40, paid: payouts.locked_paid ?? paidCount(), pot: payouts.locked_pot ?? paidCount() * 40, locked: payouts.locked_pot !== null, over: poolOver(),
    buster_on: busterOn(), raffle_winner: payouts.raffle_winner, raffle_at: payouts.raffle_at, raffle_by_hand: payouts.raffle_by_hand, ...(isAdmin() ? { sent: payouts.sent } : {}) } }),
  set_payouts(a) { payouts.split = { first: a.p_first, second: a.p_second, third: a.p_third, fourth: a.p_fourth, raffle: a.p_raffle }; return { data: null, error: null } },
  lock_payouts(a) { Object.assign(payouts, a.p_on ? { locked_pot: paidCount() * 40, locked_paid: paidCount() } : { locked_pot: null, locked_paid: null }); return { data: null, error: null } },
  draw_raffle(a) {
    const s = rpcs.get_standings({}).data as Row[], b = s.find((r) => db.players.find((p) => p.id === r.player_id)?.bot_kind === 'buster')
    const pool = b ? s.filter((r) => r.bankroll > b.bankroll) : []
    if (!pool.length) return fail('Nobody beat Buster, so there is no raffle.')
    Object.assign(payouts, { raffle_winner: a.p_player ?? pool[Math.floor(Math.random() * pool.length)].player_id, raffle_at: iso(Date.now()), raffle_by_hand: Boolean(a.p_player) })
    return { data: payouts.raffle_winner, error: null }
  },
  undo_raffle() { Object.assign(payouts, { raffle_winner: null, raffle_at: null, raffle_by_hand: false }); return { data: null, error: null } },
  mark_payout_sent(a) { payouts.sent = payouts.sent.filter((x: string) => x !== a.p_key).concat(a.p_on ? [a.p_key] : []); return { data: null, error: null } },
  place_bet: (a) => placeBet(me, a.p_game, a.p_type, a.p_pick, a.p_amount, false, null),
  admin_place_bet: (a) => isAdmin() ? placeBet(a.p_player, a.p_game, a.p_type, a.p_pick, a.p_amount, a.p_allow_late, me) : fail('Only the commissioner can do that.'),
  cancel_bet: (a) => {
    const b = db.bets.find((x) => x.id === a.p_bet)
    if (!b) return fail('Bet not found.')
    if (!isAdmin() && !gameOpen(db.games.find((x) => x.id === b.game_id)!)) return fail('Betting is closed for this game, so the bet stands.')
    db.bets = db.bets.filter((x) => x !== b)
    return { data: null, error: null }
  },
  finalize_game: (a) => {
    if (!isAdmin()) return fail('Only the commissioner can do that.')
    const gm = db.games.find((x) => x.id === a.p_game)!
    Object.assign(gm, { away_score: a.p_away, home_score: a.p_home, status: 'final' })
    settle(gm.id)
    return { data: null, error: null }
  },
  reopen_game: (a) => {
    const gm = db.games.find((x) => x.id === a.p_game)!
    Object.assign(gm, { away_score: null, home_score: null, status: 'locked' })
    db.bets.filter((b) => b.game_id === gm.id && b.result !== 'void').forEach((b) => Object.assign(b, { result: 'pending', net: 0 }))
    return { data: null, error: null }
  },
  apply_missed_bet_penalties: (a) => {
    const r = db.rounds.find((x) => x.id === a.p_round)!
    db.adjustments = db.adjustments.filter((x) => !(x.round_id === r.id && x.kind === 'penalty'))
    const out: Row[] = []
    for (const p of db.players.filter((x) => !x.disqualified)) {
      const mine = db.bets.filter((b) => b.player_id === p.id && b.result !== 'void' && db.games.find((x) => x.id === b.game_id)!.round_id === r.id)
      const bet = mine.some((b) => b.all_in) || mine.reduce((s, b) => s + b.amount, 0) >= r.min_bet
      const bank = settled(p.id)
      if (bet || bank <= 0) continue
      if (r.disqualify_on_miss) { p.disqualified = true; out.push({ player_name: p.display_name, outcome: 'disqualified' }) }
      else if (r.missed_penalty > 0) {
        const pen = Math.min(r.missed_penalty, bank)
        db.adjustments.push({ id: ++seq, player_id: p.id, round_id: r.id, kind: 'penalty', amount: -pen, reason: 'Under the round minimum: ' + r.name, created_at: iso(Date.now()) })
        out.push({ player_name: p.display_name, outcome: `-$${pen.toFixed(2)}` })
      }
    }
    return { data: out, error: null }
  },
}

class Query implements PromiseLike<{ data: any; error: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  private filters: ((r: Row) => boolean)[] = []
  private sort: [string, boolean][] = []
  private max = Infinity
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  private payload: Row | Row[] = {}
  private single = false
  private table: string
  constructor(table: string) { this.table = table }
  select() { return this }
  insert(p: Row | Row[]) { this.op = 'insert'; this.payload = p; return this }
  update(p: Row) { this.op = 'update'; this.payload = p; return this }
  upsert(p: Row) { this.op = 'upsert'; this.payload = p; return this }
  delete() { this.op = 'delete'; return this }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this }
  in(c: string, v: unknown[]) { this.filters.push((r) => v.includes(r[c])); return this }
  order(c: string, o?: { ascending?: boolean }) { this.sort.push([c, o?.ascending !== false]); return this }
  limit(n: number) { this.max = n; return this }
  maybeSingle() { this.single = true; return this }
  private run() {
    const t = this.table
    const adminOnly = !['bets'].includes(t) || this.op === 'update' || this.op === 'delete'
    if (this.op !== 'select' && adminOnly && !isAdmin()) return fail('new row violates row-level security policy')
    if (this.op === 'insert') {
      for (const p of [this.payload].flat()) db[t].push({ id: ++seq, created_at: iso(Date.now()), kind: 'manual', ...p })
      if (t === 'invites') { /* demo: invited people never sign in */ }
      return { data: null, error: null }
    }
    // Only player_names is upserted.
    if (this.op === 'upsert') {
      const n = this.payload as Row
      db[t] = [...db[t].filter((r) => r.player_id !== n.player_id), n]
      if (t === 'player_names') showName(n)
      return { data: null, error: null }
    }
    const hit = (r: Row) => this.filters.every((f) => f(r))
    if (this.op === 'update') { db[t].filter(hit).forEach((r) => { const old = { ...r }; Object.assign(r, this.payload); if (t === 'games') moveLines(old, r) }); return { data: null, error: null } }
    if (this.op === 'delete') {
      if (t === 'games') db.bets = db.bets.filter((b) => !db[t].filter(hit).some((x) => x.id === b.game_id))
      db[t] = db[t].filter((r) => !hit(r)); return { data: null, error: null }
    }
    let rows = visible(t).filter(hit).map((r) => ({ ...r }))
    for (const [c, asc] of [...this.sort].reverse())
      rows.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1))
    rows = rows.slice(0, this.max)
    return { data: this.single ? rows[0] ?? null : rows, error: null }
  }
  then<A, B>(ok?: ((v: { data: any; error: any }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) { // eslint-disable-line @typescript-eslint/no-explicit-any
    return Promise.resolve(this.run()).then(ok, bad)
  }
}

const session = () => ({ user: { id: me, email: me.replace('p-', '') + '@example.com' } })

export const demo = {
  players: () => db.players as Player[],
  me: () => me,
  switchTo(id: string) { me = id; listeners.forEach((l) => l('SIGNED_IN', session())) },
}

export function createDemoClient() {
  return {
    from: (t: string) => new Query(t),
    rpc: (name: string, args: Row = {}) => Promise.resolve(rpcs[name](args)),
    functions: {
      // Made-up scores for the demo's games in progress.
      invoke: (name: string) => Promise.resolve({
        data: name === 'live-scores'
          ? { ok: true, checked_at: new Date().toISOString(), scores: db.games
              .filter((x) => x.status !== 'final' && x.status !== 'draft' && Date.now() >= new Date(x.kickoff).getTime())
              .map((x) => ({ game_id: x.id, away_score: 17, home_score: 21, state: 'in', detail: '8:42 - 3rd', updated_at: new Date().toISOString() })) }
          : null,
        error: null,
      }),
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session: session() } }),
      onAuthStateChange: (fn: (e: string, s: unknown) => void) => { listeners.push(fn); return { data: { subscription: { unsubscribe() {} } } } },
      signOut: () => Promise.resolve({ error: null }),
      signInWithOtp: () => Promise.resolve({ error: null }),
    },
  }
}
