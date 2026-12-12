// Bringing every alg's cached analysis up to the running analyzer's version.
// The deploy runs reanalyzeStale once the new code is live (scripts/reanalyze.ts).
// Requests that read many algs' analysis call awaitCurrentAnalysis, which waits
// for that to finish rather than reanalyzing or showing analysis of another version.
import type postgres from 'postgres'
import { ANALYZER_VERSION, analyze } from '../analyzer'
import { storedAnalysis } from './case-ids'

type Sql = postgres.Sql
type Queryable = postgres.Sql | postgres.TransactionSql

/** The Postgres advisory lock a reanalysis holds, so only one runs at a time. */
export const REANALYSIS_LOCK = 'algopedia-reanalysis'
/** How long a request waits for a reanalysis before giving up with a 503. ANALYSIS_WAIT_LIMIT_MS overrides it (the HTTP tests use a short one). */
export const WAIT_LIMIT_MS = 10_000
const waitLimit = (): number => {
  const set = Number(process.env['ANALYSIS_WAIT_LIMIT_MS'])
  return Number.isFinite(set) && set > 0 ? set : WAIT_LIMIT_MS
}
/** How many algs one update writes. */
export const BATCH_SIZE = 500
/** Most passes over the stale algs before giving up, so a writer that keeps undoing the work can't hold the lock forever. */
export const MAX_PASSES = 10
/** Seconds a waiting visitor is told to wait before retrying. */
export const RETRY_AFTER_SECONDS = 15

/** Thrown when analysis is still out of date after the wait limit; the middleware turns it into a 503. */
export class AnalysisPending extends Error {
  constructor () {
    super('Analysis is being updated for a new analyzer version.')
    this.name = 'AnalysisPending'
  }
}

interface Stale { id: number, canonical: string }

/**
 * Recompute analysis from another analyzer version than this code's, holding the
 * lock, in batched writes. With `all`, every alg in the first pass. It then keeps
 * going until nothing is stale: the old revision can still be saving algs while a
 * deploy drains, and a row it writes after the first read would otherwise stay
 * stale and have every many-alg page waiting on it.
 * `afterBatch` is called after each batch is written, for tests.
 */
export async function reanalyzeStale (
  sql: Sql, options: { all?: boolean, batchSize?: number, maxPasses?: number, afterBatch?: () => Promise<void> } = {}
): Promise<{ count: number, ms: number }> {
  const started = performance.now()
  let everything = options.all === true
  const size = options.batchSize ?? BATCH_SIZE
  const maxPasses = options.maxPasses ?? MAX_PASSES
  if (!Number.isInteger(size) || size < 1) throw new Error(`The batch size must be a whole number of at least 1, not ${size}.`)
  if (!Number.isInteger(maxPasses) || maxPasses < 1) throw new Error(`The pass limit must be a whole number of at least 1, not ${maxPasses}.`)
  let count = 0
  const conn = await sql.reserve() // advisory locks belong to a connection, so hold one
  try {
    await conn`select pg_advisory_lock(hashtextextended(${REANALYSIS_LOCK}, 0))`
    try {
      for (let pass = 1; ; pass++) {
        // Read after taking the lock, so a reanalysis that just finished leaves nothing to do.
        const rows = await conn<Stale[]>`select id, canonical from algs where ${everything} or analyzer_version <> ${ANALYZER_VERSION} order by id`
        if (rows.length === 0) break
        if (pass > maxPasses) {
          throw new Error(`${rows.length} alg(s) are still on another analyzer version after ${maxPasses} passes. Something else keeps writing analysis from a different version, such as an instance of another release still serving.`)
        }
        everything = false
        for (let i = 0; i < rows.length; i += size) {
          const batch = rows.slice(i, i + size)
          const ids: number[] = []
          const analyses: string[] = []
          for (const row of batch) {
            const r = await analyze(row.canonical)
            if (!r.ok) throw new Error(`Stored alg no longer parses: ${row.canonical}: ${r.error}`)
            if (r.analysis.canonical !== row.canonical) {
              // A change to canonical notation would change page identity; that needs a deliberate migration.
              throw new Error(`Canonical form changed: ${row.canonical} → ${r.analysis.canonical}`)
            }
            // The cases it finds are known by their stored ids, which an unlisted set's new case gets here, under the lock.
            ids.push(row.id)
            analyses.push(JSON.stringify(await storedAnalysis(conn, r.analysis)))
          }
          await conn`
            update algs set analysis = v.analysis::jsonb, analyzer_version = ${ANALYZER_VERSION}, analyzed_at = now()
            from unnest(${ids}::bigint[], ${analyses}::text[]) as v(id, analysis)
            where algs.id = v.id`
          count += batch.length
          await options.afterBatch?.()
        }
      }
      return { count, ms: Math.round(performance.now() - started) }
    } finally {
      await conn`select pg_advisory_unlock(hashtextextended(${REANALYSIS_LOCK}, 0))`
    }
  } finally {
    conn.release()
  }
}

/** Whether any alg's analysis is from another analyzer version than this code's. */
export async function hasStaleAnalysis (sql: Queryable): Promise<boolean> {
  const [row] = await sql<Array<{ stale: boolean }>>`select exists (select 1 from algs where analyzer_version <> ${ANALYZER_VERSION}) as stale`
  return row?.stale ?? false
}

/**
 * Resolves once every alg's analysis is current, polling while a reanalysis (which
 * holds the lock) works. Throws AnalysisPending if that takes longer than the limit.
 * It never reanalyzes the algs itself.
 */
export async function awaitCurrentAnalysis (sql: Queryable, options: { limitMs?: number, pollMs?: number } = {}): Promise<void> {
  const limit = options.limitMs ?? waitLimit()
  const poll = options.pollMs ?? 200
  const deadline = Date.now() + limit
  while (await hasStaleAnalysis(sql)) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new AnalysisPending()
    await new Promise((resolve) => setTimeout(resolve, Math.min(poll, remaining)))
  }
}
