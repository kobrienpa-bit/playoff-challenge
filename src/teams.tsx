import { useState, type ReactNode } from 'react'

/* Team logos next to team names. Kevin types team names by hand ("Packers", "Green Bay", "LA Rams"),
   so names are matched loosely to an NFL team; anything else (a college team, a typo) shows a small
   initials badge instead. Logos come from ESPN's image server, the same source as the live scores. */

const NFL: [string, string[]][] = [
  ['ari', ['cardinals', 'arizona']], ['atl', ['falcons', 'atlanta']], ['bal', ['ravens', 'baltimore']],
  ['buf', ['bills', 'buffalo']], ['car', ['panthers', 'carolina']], ['chi', ['bears', 'chicago']],
  ['cin', ['bengals', 'cincinnati']], ['cle', ['browns', 'cleveland']], ['dal', ['cowboys', 'dallas']],
  ['den', ['broncos', 'denver']], ['det', ['lions', 'detroit']], ['gb', ['packers', 'green bay']],
  ['hou', ['texans', 'houston']], ['ind', ['colts', 'indianapolis']], ['jax', ['jaguars', 'jacksonville', 'jags']],
  ['kc', ['chiefs', 'kansas city']], ['lv', ['raiders', 'las vegas']], ['lac', ['chargers', 'la chargers', 'los angeles chargers']],
  ['lar', ['rams', 'la rams', 'los angeles rams']], ['mia', ['dolphins', 'miami']], ['min', ['vikings', 'minnesota']],
  ['ne', ['patriots', 'new england', 'pats']], ['no', ['saints', 'new orleans']], ['nyg', ['giants', 'ny giants', 'new york giants']],
  ['nyj', ['jets', 'ny jets', 'new york jets']], ['phi', ['eagles', 'philadelphia']], ['pit', ['steelers', 'pittsburgh']],
  ['sf', ['49ers', 'niners', 'san francisco']], ['sea', ['seahawks', 'seattle']], ['tb', ['buccaneers', 'bucs', 'tampa bay', 'tampa']],
  ['ten', ['titans', 'tennessee']], ['wsh', ['commanders', 'washington']],
]

/** ESPN's code for an NFL team name, or null. Tries the whole name, then its last word ("Green Bay Packers" -> "packers"). */
export function nflCode(name: string): string | null {
  const n = name.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
  const last = n.split(' ').pop() ?? ''
  for (const [code, names] of NFL) if (names.includes(n)) return code
  for (const [code, names] of NFL) if (names.includes(last)) return code
  return null
}

/** A small team logo, sized to the text around it. Decorative: the team name is always written next to it. */
export function TeamLogo({ team }: { team: string }) {
  const code = nflCode(team)
  const [broken, setBroken] = useState(false)
  if (!code || broken) {
    const initials = team.trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase()
    return <span className="team-logo team-init" aria-hidden="true">{initials}</span>
  }
  return <img className="team-logo" src={`https://a.espncdn.com/i/teamlogos/nfl/500/${code}.png`} alt="" aria-hidden="true" loading="lazy" onError={() => setBroken(true)} />
}

/** "Bears @ Bills" with a small logo before each team name. */
export function Matchup({ g }: { g: { away_team: string; home_team: string } }) {
  return <><TeamText team={g.away_team}>{g.away_team}</TeamText> @ <TeamText team={g.home_team}>{g.home_team}</TeamText></>
}

/** Text that starts with a team name ("Jaguars -5.5"), with that team's logo before it. No team (a total) = plain text. */
export function TeamText({ team, children }: { team?: string | null; children: ReactNode }) {
  if (!team) return <>{children}</>
  return <span className="mu-t"><TeamLogo team={team} />{children}</span>
}

/** The team a spread bet is on, or null for an over/under. */
export function betTeam(b: { bet_type: string; pick: string }, g?: { away_team: string; home_team: string }) {
  if (!g || b.bet_type !== 'spread') return null
  return b.pick === 'home' ? g.home_team : g.away_team
}
