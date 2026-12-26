import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Game, Player, Round } from './types'

/** Rounds, games and players, shared by every page. */
export function usePoolData(enabled: boolean) {
  const [rounds, setRounds] = useState<Round[]>([])
  const [games, setGames] = useState<Game[]>([])
  const [players, setPlayers] = useState<Player[]>([])
  const [version, setVersion] = useState(0)

  const reload = useCallback(async () => {
    const [r, g, p] = await Promise.all([
      supabase.from('rounds').select('*').order('sort_order'),
      supabase.from('games').select('*').order('kickoff'),
      supabase.from('players').select('*').order('display_name'),
    ])
    if (r.data) setRounds(r.data)
    if (g.data) setGames(g.data)
    if (p.data) setPlayers(p.data)
    setVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    if (!enabled) return
    reload()
    const t = setInterval(reload, 60_000)
    return () => clearInterval(t)
  }, [enabled, reload])

  return { rounds, games, players, reload, version }
}

export type PoolData = ReturnType<typeof usePoolData>
