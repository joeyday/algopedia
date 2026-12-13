import { DATABASE_URL } from 'astro:env/server'
import { ensureBuiltInPages } from './case-ids'
import { connect } from './pg'
import { onceReady } from './ready'

/** One pool per server process. Neon suspends when idle, so the first query after a quiet spell is slow. */
export const sql = connect(DATABASE_URL)
export type Sql = typeof sql

/**
 * Setup to finish once per process, before any request is served (src/middleware.ts waits for it): the sets
 * and the cases the engine lists are pages (a set that gains cases has them registered here), and every case's
 * stored id is loaded, which the code that lists a set's cases reads without asking the database each time.
 * A failure (the database down, a migration not yet run) fails the requests that wait for it, and the next
 * request tries again.
 */
export const ready = onceReady(async () => { await ensureBuiltInPages(sql) })
