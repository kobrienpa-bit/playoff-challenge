export type Round = {
  id: number
  name: string
  sort_order: number
  min_bet: number
  missed_penalty: number
  disqualify_on_miss: boolean
}

export type GameStatus = 'draft' | 'open' | 'locked' | 'final'

export type Game = {
  id: number
  round_id: number
  away_team: string
  home_team: string
  kickoff: string
  /** False once a commissioner sets the kickoff by hand: the schedule feed then leaves it alone. */
  kickoff_auto?: boolean
  spread: number | null
  total: number | null
  status: GameStatus
  away_score: number | null
  home_score: number | null
}

export type BetType = 'spread' | 'total'
export type Pick = 'home' | 'away' | 'over' | 'under'

export type Bet = {
  id: number
  player_id: string
  game_id: number
  bet_type: BetType
  pick: Pick
  amount: number
  line: number
  result: 'pending' | 'win' | 'loss' | 'push' | 'void'
  net: number
  all_in: boolean
  entered_by: string | null
  /** Set when the bet was cancelled because its line moved. */
  line_move_id?: number | null
  created_at: string
}

export type Player = {
  id: string
  display_name: string
  is_admin: boolean
  disqualified: boolean
  paid: boolean
  is_bot?: boolean
  bot_kind?: string | null
}

export type Standing = {
  player_id: string
  display_name: string
  bankroll: number
  pending: number
  bets_open: number
  record: string
  disqualified: boolean
  rank: number | null
}

export type Adjustment = {
  id: number
  player_id: string
  round_id: number | null
  kind: 'penalty' | 'manual'
  amount: number
  reason: string
  created_at: string
}

export type Announcement = { id: number; body: string; created_at: string }

export type Settings = {
  pool_name: string
  starting_bankroll: number
  entry_fee: number
  payment_note: string
}
