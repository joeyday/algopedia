// Parsing and canonical notation. This file and the other analyzer files are the
// only places that touch cubing.js, so the rest of the app depends on our types.
import { Alg, Commutator, Conjugate, Grouping, Move } from 'cubing/alg'
import { parseErrors } from '../../copy'

export type MoveKind = 'face' | 'wide' | 'slice' | 'rotation'

export interface ParsedMove {
  /** Family in canonical spelling: R, Rw, M, x, … */
  family: string
  /** 1, 2 or -1 (prime). */
  amount: 1 | 2 | -1
  kind: MoveKind
}

export class AlgSyntaxError extends Error {
  override name = 'AlgSyntaxError'
}

const FACE = new Set(['U', 'D', 'F', 'B', 'R', 'L'])
const WIDE = new Set(['Uw', 'Dw', 'Fw', 'Bw', 'Rw', 'Lw'])
const SLICE = new Set(['M', 'E', 'S'])
const ROTATION = new Set(['x', 'y', 'z'])
const LOWERCASE_WIDE: Record<string, string> = { u: 'Uw', d: 'Dw', f: 'Fw', b: 'Bw', r: 'Rw', l: 'Lw' }

export const PRIME = '′'

export function kindOf (family: string): MoveKind {
  if (FACE.has(family)) return 'face'
  if (WIDE.has(family)) return 'wide'
  if (SLICE.has(family)) return 'slice'
  return 'rotation'
}

export function formatMove (m: ParsedMove): string {
  return m.family + (m.amount === 2 ? '2' : m.amount === -1 ? PRIME : '')
}

export function formatMoves (moves: readonly ParsedMove[]): string {
  return moves.map(formatMove).join(' ')
}

/** The same moves as a string cubing.js can parse (ASCII prime). */
export function toCubingString (moves: readonly ParsedMove[]): string {
  return formatMoves(moves).replaceAll(PRIME, "'")
}

/**
 * Parse free-form input into a flat list of moves.
 *
 * Accepts `'`, `′` and `’` as primes, lowercase wide moves (`r` → `Rw`), and
 * cubing.js's repeats, commutators and conjugates, which are expanded. A
 * trailing square bracket with no comma or colon is a closing rotation and is
 * returned separately, unchecked: the analyzer always recomputes it.
 */
export function parseAlg (input: string): { moves: ParsedMove[], typedClosing: ParsedMove[] } {
  let text = input.replace(/[′’`´]/g, "'").trim()
  let typedClosing: ParsedMove[] = []
  const closing = /\[([^[\],:]*)\]\s*$/.exec(text)
  if (closing != null) {
    typedClosing = toMoves(closing[1] ?? '')
    if (typedClosing.some((m) => m.kind !== 'rotation')) {
      throw new AlgSyntaxError(parseErrors.closingBracketRotationsOnly)
    }
    text = text.slice(0, closing.index).trim()
  }
  const moves = toMoves(text)
  if (moves.length === 0) throw new AlgSyntaxError(parseErrors.noMoves)
  return { moves, typedClosing }
}

/** The most moves an alg may expand to, repeats and nested groups included. Far more than any real alg. */
export const MAX_EXPANDED_MOVES = 300

/** How many moves an alg would expand to, worked out without expanding it, and stopping once it is over the limit. */
function expandedSize (nodes: Iterable<{ toString: () => string }>): number {
  let n = 0
  for (const node of nodes) {
    if (node instanceof Grouping) n += Math.abs(node.amount) * expandedSize(node.alg.childAlgNodes())
    else if (node instanceof Commutator) n += 2 * (expandedSize(node.A.childAlgNodes()) + expandedSize(node.B.childAlgNodes()))
    else if (node instanceof Conjugate) n += 2 * expandedSize(node.A.childAlgNodes()) + expandedSize(node.B.childAlgNodes())
    else n++
    if (n > MAX_EXPANDED_MOVES) return n
  }
  return n
}

function toMoves (text: string): ParsedMove[] {
  let alg: Alg
  try {
    const parsed = new Alg(text)
    if (expandedSize(parsed.childAlgNodes()) > MAX_EXPANDED_MOVES) throw new AlgSyntaxError(parseErrors.tooLong(MAX_EXPANDED_MOVES))
    alg = parsed.expand()
  } catch (e) {
    if (e instanceof AlgSyntaxError) throw e
    throw new AlgSyntaxError(cleanCubingError(e))
  }
  const out: ParsedMove[] = []
  for (const node of alg.childAlgNodes()) {
    if (!(node instanceof Move)) {
      const s = node.toString().trim()
      if (s === '' || s.startsWith('//') || s === '.') continue // newlines, comments, pauses
      throw new AlgSyntaxError(parseErrors.unexpected(s))
    }
    out.push(toParsedMove(node))
  }
  return out
}

function toParsedMove (node: Move): ParsedMove {
  const raw = node.toString()
  if (node.innerLayer != null || node.outerLayer != null) {
    throw new AlgSyntaxError(parseErrors.layerNumbers(raw))
  }
  const family = LOWERCASE_WIDE[node.family] ?? node.family
  if (!FACE.has(family) && !WIDE.has(family) && !SLICE.has(family) && !ROTATION.has(family)) {
    throw new AlgSyntaxError(parseErrors.notAMove(raw))
  }
  const a = ((node.amount % 4) + 4) % 4
  if (a === 0) throw new AlgSyntaxError(parseErrors.doesNothing(raw))
  const amount = a === 1 ? 1 : a === 2 ? 2 : -1
  return { family, amount, kind: kindOf(family) }
}

function cleanCubingError (e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  const cleaned = msg.replace(/^Error:\s*/, '').replace(/'/g, PRIME)
  return cleaned !== '' ? cleaned : parseErrors.unreadable
}
