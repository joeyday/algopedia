// Parsing and canonical notation. This file and the other analyzer files are the
// only places that touch cubing.js, so the rest of the app depends on our types.
import { Alg, Move } from "cubing/alg";

export type MoveKind = "face" | "wide" | "slice" | "rotation";

export interface ParsedMove {
  /** Family in canonical spelling: R, Rw, M, x, … */
  family: string;
  /** 1, 2 or -1 (prime). */
  amount: 1 | 2 | -1;
  kind: MoveKind;
}

export class AlgSyntaxError extends Error {
  override name = "AlgSyntaxError";
}

const FACE = new Set(["U", "D", "F", "B", "R", "L"]);
const WIDE = new Set(["Uw", "Dw", "Fw", "Bw", "Rw", "Lw"]);
const SLICE = new Set(["M", "E", "S"]);
const ROTATION = new Set(["x", "y", "z"]);
const LOWERCASE_WIDE: Record<string, string> = { u: "Uw", d: "Dw", f: "Fw", b: "Bw", r: "Rw", l: "Lw" };

export const PRIME = "′";

export function kindOf(family: string): MoveKind {
  if (FACE.has(family)) return "face";
  if (WIDE.has(family)) return "wide";
  if (SLICE.has(family)) return "slice";
  return "rotation";
}

export function formatMove(m: ParsedMove): string {
  return m.family + (m.amount === 2 ? "2" : m.amount === -1 ? PRIME : "");
}

export function formatMoves(moves: readonly ParsedMove[]): string {
  return moves.map(formatMove).join(" ");
}

/** The same moves as a string cubing.js can parse (ASCII prime). */
export function toCubingString(moves: readonly ParsedMove[]): string {
  return formatMoves(moves).replaceAll(PRIME, "'");
}

/**
 * Parse free-form input into a flat list of moves.
 *
 * Accepts `'`, `′` and `’` as primes, lowercase wide moves (`r` → `Rw`), and
 * cubing.js's repeats, commutators and conjugates, which are expanded. A
 * trailing square bracket with no comma or colon is a closing rotation and is
 * returned separately, unchecked: the analyzer always recomputes it.
 */
export function parseAlg(input: string): { moves: ParsedMove[]; typedClosing: ParsedMove[] } {
  let text = input.replace(/[′’`´]/g, "'").trim();
  let typedClosing: ParsedMove[] = [];
  const closing = /\[([^\[\],:]*)\]\s*$/.exec(text);
  if (closing) {
    typedClosing = toMoves(closing[1]!);
    if (typedClosing.some((m) => m.kind !== "rotation")) {
      throw new AlgSyntaxError("Only rotations (x, y, z) can go in the closing bracket.");
    }
    text = text.slice(0, closing.index).trim();
  }
  const moves = toMoves(text);
  if (moves.length === 0) throw new AlgSyntaxError("Enter at least one move.");
  return { moves, typedClosing };
}

function toMoves(text: string): ParsedMove[] {
  let alg: Alg;
  try {
    alg = new Alg(text).expand();
  } catch (e) {
    throw new AlgSyntaxError(cleanCubingError(e));
  }
  const out: ParsedMove[] = [];
  for (const node of alg.childAlgNodes()) {
    if (!(node instanceof Move)) {
      const s = node.toString().trim();
      if (s === "" || s.startsWith("//") || s === ".") continue; // newlines, comments, pauses
      throw new AlgSyntaxError(`Unexpected “${s}”.`);
    }
    out.push(toParsedMove(node));
  }
  return out;
}

function toParsedMove(node: Move): ParsedMove {
  const raw = node.toString();
  if (node.innerLayer != null || node.outerLayer != null) {
    throw new AlgSyntaxError(`“${raw}”: layer numbers aren’t supported on 3×3×3.`);
  }
  const family = LOWERCASE_WIDE[node.family] ?? node.family;
  if (!FACE.has(family) && !WIDE.has(family) && !SLICE.has(family) && !ROTATION.has(family)) {
    throw new AlgSyntaxError(`“${raw}” isn’t a 3×3×3 move.`);
  }
  const a = ((node.amount % 4) + 4) % 4;
  if (a === 0) throw new AlgSyntaxError(`“${raw}” does nothing.`);
  const amount = a === 1 ? 1 : a === 2 ? 2 : -1;
  return { family, amount, kind: kindOf(family) };
}

function cleanCubingError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/^Error:\s*/, "").replace(/'/g, PRIME) || "Couldn’t read that alg.";
}
