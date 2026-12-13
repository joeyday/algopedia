// Reading algs by alg set and case. The case each alg solves is part of its
// cached analysis, so these are containment queries on that JSON.
import type postgres from 'postgres'
import { type AlgSetId, type CubeState, type StoredMembership } from '../analyzer'
import { awaitCurrentAnalysis } from './reanalysis'

type Sql = postgres.Sql | postgres.TransactionSql

export interface SetMember {
  canonical: string
  stm: number
  caseState: CubeState
  membership: StoredMembership
}

/** Every alg on the site in this set, optionally only those solving one case; shortest first. */
export async function algsInSet (sql: Sql, setId: AlgSetId, caseId?: string): Promise<SetMember[]> {
  await awaitCurrentAnalysis(sql)
  const filter = [caseId !== undefined ? { id: setId, caseId } : { id: setId }]
  const rows = await sql<Array<{ canonical: string, stm: number, case_state: CubeState, sets: StoredMembership[] }>>`
    select canonical, (analysis->>'stm')::int as stm, analysis->'caseState' as case_state, analysis->'sets' as sets
    from algs where analysis->'sets' @> ${sql.json(filter)}
    order by (analysis->>'stm')::int, canonical`
  return rows.map((r) => {
    const membership = r.sets.find((s) => s.id === setId)
    if (membership === undefined) throw new Error(`${r.canonical} matched set ${setId} but has no membership in it.`)
    return { canonical: r.canonical, stm: r.stm, caseState: r.case_state, membership }
  })
}

/** How many algs on the site are in each set. */
export async function algCountsBySet (sql: Sql): Promise<Map<string, number>> {
  await awaitCurrentAnalysis(sql)
  const rows = await sql<Array<{ id: string, n: number }>>`
    select s->>'id' as id, count(*)::int as n from algs, jsonb_array_elements(analysis->'sets') as s group by 1`
  return new Map(rows.map((r) => [r.id, r.n]))
}
