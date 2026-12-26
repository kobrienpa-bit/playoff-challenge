/* How a position is written when players are level: "T1" in tables, "tied for 1st" in sentences. */
import { ordinal } from './whatif'

/** True when more than one of the given ranks equals this one. */
export const isTied = (rank: number, all: Iterable<number | null | undefined>) => {
  let n = 0
  for (const r of all) if (r === rank) n++
  return n > 1
}

/** "T1" when the position is shared, otherwise "1". */
export const rankLabel = (rank: number, all: Iterable<number | null | undefined>) => (isTied(rank, all) ? 'T' : '') + rank

/** "tied for 1st" when the position is shared, otherwise "1st". */
export const placeText = (rank: number, tied: boolean) => (tied ? 'tied for ' : '') + ordinal(rank)
