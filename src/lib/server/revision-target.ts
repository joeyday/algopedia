// Finding the page a revision belongs to, from the revision's id alone: what
// /revision/<id> and /diff/<id> need. Every kind of page keeps its revisions in
// the one `revisions` table, so an id names exactly one revision of one page,
// whatever that page is called now.
import type postgres from 'postgres'
import type { AlgSetDefinition } from '../analyzer/sets'
import type { CaseRecord } from '../case-names'
import type { SetRecord } from '../set-names'
import { findAlgById, getRevision, latestRevision, previousRevision, type AlgRow, type RevisionRow } from './algs'
import { findSet } from './cases'
import {
  findCasePage, getCaseRevision, latestCaseRevision, previousCaseRevision, type CaseRevisionRow
} from './case-pages'
import {
  findSetPage, getSetRevision, latestSetRevision, previousSetRevision, type SetRevisionRow
} from './set-pages'
import {
  currentMethods, getMethodRevision, previousMethodRevision, type CurrentMethod, type MethodRevisionRow
} from './methods'
import {
  currentPuzzles, getPuzzleRevision, previousPuzzleRevision, type CurrentPuzzle, type PuzzleRevisionRow
} from './puzzles'

type Sql = postgres.Sql | postgres.TransactionSql

/** A revision, the one before it on its page, and the page it belongs to as it is now. `latestId` is the page's newest revision. */
export type RevisionTarget =
  | { kind: 'alg', alg: AlgRow, rev: RevisionRow, prev: RevisionRow | undefined, latestId: number }
  | { kind: 'set', set: AlgSetDefinition, current: SetRecord, rev: SetRevisionRow, prev: SetRevisionRow | undefined, latestId: number }
  | { kind: 'case', set: AlgSetDefinition, caseId: string, current: CaseRecord, rev: CaseRevisionRow, prev: CaseRevisionRow | undefined, latestId: number }
  | { kind: 'method', method: CurrentMethod, rev: MethodRevisionRow, prev: MethodRevisionRow | undefined, latestId: number }
  | { kind: 'puzzle', puzzle: CurrentPuzzle, rev: PuzzleRevisionRow, prev: PuzzleRevisionRow | undefined, latestId: number }

/** A revision id as a URL spells it: digits, with no leading zero, that make a safe integer. Anything else names no revision. */
export function parseRevisionId (segment: string | undefined): number | undefined {
  if (segment === undefined || !/^[1-9]\d{0,15}$/.test(segment)) return undefined
  const id = Number(segment)
  return Number.isSafeInteger(id) ? id : undefined
}

interface Owner { alg_id: number | null, case_page_id: number | null, set_page_id: number | null, method_id: number | null, puzzle_id: number | null, case_set_id: string | null, case_id: string | null, set_id: string | null }

/** The revision with this id and what it belongs to, or nothing if there's no such revision. `withPrevious` also loads the revision before it, for a diff. */
export async function findRevisionTarget (sql: Sql, id: number, withPrevious: boolean): Promise<RevisionTarget | undefined> {
  const [owner] = await sql<Owner[]>`
    select r.alg_id, r.case_page_id, r.set_page_id, r.method_id, r.puzzle_id, c.set_id as case_set_id, c.case_id, s.set_id
    from revisions r left join case_pages c on c.id = r.case_page_id left join set_pages s on s.id = r.set_page_id
    where r.id = ${id}`
  if (owner === undefined) return undefined

  if (owner.alg_id !== null) {
    const alg = await findAlgById(sql, owner.alg_id)
    if (alg === undefined) return undefined
    const rev = await getRevision(sql, alg.id, id)
    const latest = await latestRevision(sql, alg.id)
    if (rev === undefined || latest === undefined) return undefined
    return { kind: 'alg', alg, rev, prev: withPrevious ? await previousRevision(sql, alg.id, id) : undefined, latestId: latest.id }
  }
  if (owner.case_page_id !== null && owner.case_set_id !== null && owner.case_id !== null) {
    const set = findSet(owner.case_set_id)
    const page = await findCasePage(sql, owner.case_set_id, owner.case_id)
    if (set === undefined || page === undefined) return undefined
    const rev = await getCaseRevision(sql, page.id, id)
    const latest = await latestCaseRevision(sql, page.id)
    if (rev === undefined || latest === undefined) return undefined
    return {
      kind: 'case',
      set,
      caseId: owner.case_id,
      current: latest,
      rev,
      latestId: latest.id,
      prev: withPrevious ? await previousCaseRevision(sql, page.id, id) : undefined
    }
  }
  if (owner.set_page_id !== null && owner.set_id !== null) {
    const set = findSet(owner.set_id)
    const page = await findSetPage(sql, owner.set_id)
    if (set === undefined || page === undefined) return undefined
    const rev = await getSetRevision(sql, page.id, id)
    const latest = await latestSetRevision(sql, page.id)
    if (rev === undefined || latest === undefined) return undefined
    return { kind: 'set', set, current: latest, rev, latestId: latest.id, prev: withPrevious ? await previousSetRevision(sql, page.id, id) : undefined }
  }
  if (owner.method_id !== null) {
    const method = (await currentMethods(sql)).find((m) => m.id === owner.method_id)
    if (method === undefined) return undefined
    const rev = await getMethodRevision(sql, method.id, id)
    if (rev === undefined) return undefined
    return { kind: 'method', method, rev, latestId: method.revisionId, prev: withPrevious ? await previousMethodRevision(sql, method.id, id) : undefined }
  }
  if (owner.puzzle_id !== null) {
    const puzzle = (await currentPuzzles(sql)).find((p) => p.id === owner.puzzle_id)
    if (puzzle === undefined) return undefined
    const rev = await getPuzzleRevision(sql, puzzle.id, id)
    if (rev === undefined) return undefined
    return { kind: 'puzzle', puzzle, rev, latestId: puzzle.revisionId, prev: withPrevious ? await previousPuzzleRevision(sql, puzzle.id, id) : undefined }
  }
  return undefined
}
