// The fields a method diff compares (see components/MethodDiff.astro): its puzzle by name, its alg
// sets are shown by name, one per line in order, not by the ids they are stored as.
import type { MethodRecord } from '../method-names'
import { setLabel } from '../set-names'
import { methodPage as copy } from '../../copy'

export interface DiffField { label: string, before: string, after: string }

/** The fields of a method's record that differ, as lines of text to diff. `names` are the sets' community names by id; a set without one goes by the name it was built with. `puzzleNames` are the puzzles' names by row id. */
export function methodDiffFields (before: MethodRecord | undefined, after: MethodRecord, names: ReadonlyMap<string, string>, puzzleNames: ReadonlyMap<number, string> = new Map()): DiffField[] {
  const puzzle = (r: MethodRecord | undefined): string => r === undefined ? '' : puzzleNames.get(r.puzzleId) ?? String(r.puzzleId)
  const sets = (r: MethodRecord | undefined): string => r?.setIds.map((id) => setLabel(id, names.get(id))).join('\n') ?? ''
  return [
    { label: copy.diffLabels.puzzle, before: puzzle(before), after: puzzle(after) },
    { label: copy.diffLabels.name, before: before?.name ?? '', after: after.name },
    { label: copy.diffLabels.aliases, before: before?.aliases.join('\n') ?? '', after: after.aliases.join('\n') },
    { label: copy.diffLabels.sets, before: sets(before), after: sets(after) },
    { label: copy.diffLabels.body, before: before?.body ?? '', after: after.body }
  ].filter((f) => f.before !== f.after)
}
