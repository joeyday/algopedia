// The `/puzzle/<puzzle>` part of the paths below a puzzle (/puzzle/3x3x3/method/CFOP,
// /puzzle/3x3x3/set/PLL/T-perm): which puzzle it names and whether the request is
// for another spelling of it. A puzzle is reached by its page id, its name or an
// alias, and served in place whichever it is; another spelling of its name
// redirects (301), and a name it has let go of does too (302), as for a method.
import type postgres from 'postgres'
import { puzzlePath, puzzleRoute } from '../puzzle-names'
import { puzzleForSegment, type CurrentPuzzle } from './puzzles'

/** What a nested route does for the puzzle segment of its path. */
export type NestedPuzzle =
  | { kind: 'puzzle', puzzle: CurrentPuzzle }
  | { kind: 'redirect', to: string, status: 301 | 302 }
  | { kind: 'missing' }

/**
 * The puzzle a raw path segment leads to, or where to send the request instead.
 * `rest` is the path below the puzzle's (`/method/CFOP`), and `search` the query,
 * both kept when it redirects. A POST is never redirected, since the form would be lost.
 */
export async function nestedPuzzle (sql: postgres.Sql, segment: string, rest: string, search: string, method: string): Promise<NestedPuzzle> {
  const reached = await puzzleForSegment(sql, segment)
  if (reached === undefined) return { kind: 'missing' }
  const { found, byId } = reached
  if (!byId && method !== 'POST') {
    const route = puzzleRoute(found, segment)
    if (route.action === 'redirect') return { kind: 'redirect', to: `${puzzlePath(found.puzzle.name)}${rest}${search}`, status: route.status }
  }
  return { kind: 'puzzle', puzzle: found.puzzle }
}
