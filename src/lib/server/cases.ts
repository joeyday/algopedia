// The cases shown on set and case pages: every case of a last-layer set, or,
// for F2L, the cases that algs on the site solve.
import { ALG_SETS, type AlgSetDefinition } from "../analyzer/sets";
import { aufVariants, caseKeyFromVariants, enumerateCases } from "../analyzer/cases";
import { renderDiagram } from "../analyzer/diagram";
import type { CubeState } from "../analyzer/types";
import { fraction } from "../ui/format";
import type { SetMember } from "./sets";

export interface CaseCard {
  id: string;
  /** Canonical diagram: the AUF of the case whose masked view sorts first. */
  diagram: string;
  /** e.g. "1/72", or null when the set's cases aren't enumerated. */
  probability: string | null;
  algs: SetMember[];
}

export const findSet = (id: string): AlgSetDefinition | undefined => ALG_SETS.find((s) => s.id === id);

function card(set: AlgSetDefinition, id: string, representative: CubeState, probability: string | null, algs: SetMember[]): CaseCard {
  return { id, diagram: renderDiagram(representative, set.mask, set.view, `${set.name} case ${id}`), probability, algs };
}

/** Every case of the set, most likely first; for F2L only cases with algs. Algs grouped under their case. */
export function caseCards(set: AlgSetDefinition, members: SetMember[]): { cards: CaseCard[]; skip: string | null } {
  const byCase = new Map<string, SetMember[]>();
  for (const m of members) {
    if (!m.membership.caseId) continue;
    byCase.set(m.membership.caseId, [...(byCase.get(m.membership.caseId) ?? []), m]);
  }
  const all = enumerateCases(set.id);
  if (all) {
    return {
      cards: all.cases.map((c) => card(set, c.id, c.representative, fraction(c.states, all.total), byCase.get(c.id) ?? [])),
      skip: fraction(Math.round(all.skipProbability * all.total), all.total),
    };
  }
  const cards = [...byCase].map(([id, algs]) =>
    card(set, id, caseKeyFromVariants(aufVariants(algs[0]!.caseState), set.mask).representative, null, algs));
  return { cards, skip: null };
}
