// The closing rotation: the whole-cube rotation that returns the cube to the
// orientation it started in (see "Closing rotation" in docs/design-spec.md).
import type { KPuzzle, KTransformation } from "cubing/kpuzzle";
import { type ParsedMove } from "./notation";
import { transformationOf } from "./cube";

const AXES = ["y", "x", "z"] as const; // tie-break preference
const AMOUNTS = [1, -1, 2] as const;

/**
 * Every spelling of up to two rotations, in preference order: fewest moves
 * first, then move by move, y before x before z (and 1 before ′ before 2).
 * Every one of the 24 orientations has a spelling of at most two moves.
 */
function rotationSpellings(): ParsedMove[][] {
  const singles: ParsedMove[] = AXES.flatMap((family) =>
    AMOUNTS.map((amount) => ({ family, amount, kind: "rotation" as const })),
  );
  const out: ParsedMove[][] = [[]];
  for (const a of singles) out.push([a]);
  for (const a of singles) for (const b of singles) if (a.family !== b.family) out.push([a, b]);
  return out;
}

const SPELLINGS = rotationSpellings();

const centerKey = (t: KTransformation) => t.transformationData.CENTERS!.permutation.join(",");

/**
 * Split moves into the body and the closing rotation that should follow it.
 * Rotations typed at the end are folded into the closing rotation, since they
 * only change how the cube is held afterward.
 */
export function withClosingRotation(
  kpuzzle: KPuzzle,
  moves: readonly ParsedMove[],
): { body: ParsedMove[]; closing: ParsedMove[] } {
  const body = [...moves];
  while (body.length > 0 && body[body.length - 1]!.kind === "rotation") body.pop();
  const bodyT = transformationOf(kpuzzle, body);
  const identity = centerKey(kpuzzle.identityTransformation());
  const closing = SPELLINGS.find(
    (s) => centerKey(bodyT.applyTransformation(transformationOf(kpuzzle, s))) === identity,
  );
  if (!closing) throw new Error("No closing rotation found; this is a bug.");
  return { body, closing: [...closing] };
}
