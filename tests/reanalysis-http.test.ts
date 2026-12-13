// What a visitor gets while a reanalysis is pending: the production build,
// serving a throwaway schema with stale algs and a short wait limit. Like the
// other database tests, these run only when SEARCH_TEST_DATABASE_URL names a
// database (see ./test-db).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ANALYZER_VERSION, analyze } from '../src/lib/analyzer'
import { algPath } from '../src/lib/alg-url'
import { SET_ID } from '../src/lib/analyzer/sets'
import { createAlg } from '../src/lib/server/algs'
import { caseIdFor } from '../src/lib/server/case-ids'
import { reanalyzeStale } from '../src/lib/server/reanalysis'
import { updating } from '../src/copy'
import { seedListedCases, useTestCaseIds } from './case-registry'
import { createTestDb, type TestDb } from './test-db'

useTestCaseIds()

const url = process.env.SEARCH_TEST_DATABASE_URL
const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = `node_modules/.cache/algopedia-reanalysis-test-${process.pid}`
const SUNE = "R U R' U R U2 R'"

async function freePort (): Promise<number> {
  return await new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => { resolve(typeof address === 'object' && address !== null ? address.port : 0) })
    })
  })
}

describe.skipIf(url === undefined)('pages while analysis is out of date', () => {
  let db: TestDb
  let server: ChildProcess | undefined
  let origin = ''
  let log = ''
  let caseId = ''
  const sune = { canonical: '' }
  let other = ''

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'reanalysis_http')
    await seedListedCases(db.sql)
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VITE|NODE_ENV$|MODE$|DEV$|PROD$)/.test(k)))
    await promisify(execFile)('npx', ['astro', 'build', '--outDir', outDir], { cwd: root, env: { ...env, ASTRO_TELEMETRY_DISABLED: '1' }, maxBuffer: 1 << 26 })
    const port = await freePort()
    origin = `http://localhost:${port}`
    const target = new URL(url)
    target.searchParams.set('search_path', `${db.schema},public`)
    server = spawn(process.execPath, [`${outDir}/server/entry.mjs`], {
      cwd: root,
      env: { ...env, HOST: 'localhost', PORT: String(port), DATABASE_URL: target.href, IP_HASH_KEY: 'test', EDITING_DISABLED: 'false', ANALYSIS_WAIT_LIMIT_MS: '400' }
    })
    server.stderr?.on('data', (d) => { log += String(d) })
    await new Promise<void>((resolve, reject) => {
      server?.stdout?.on('data', (d) => { if (String(d).includes('listening')) resolve() })
      server?.on('exit', () => { reject(new Error(`The server stopped: ${log}`)) })
    })
    const result = await analyze(SUNE)
    if (!result.ok) throw new Error(result.error)
    caseId = caseIdFor(SET_ID.OLL, result.analysis.sets.find((s) => s.id === SET_ID.OLL)?.caseKey ?? '')
    sune.canonical = result.analysis.canonical
    await createAlg(db.sql, result.analysis, { ipHash: null, prefixHash: null })
    const second = await analyze("F R U R' U' F'")
    if (!second.ok) throw new Error(second.error)
    other = second.analysis.canonical
    await createAlg(db.sql, second.analysis, { ipHash: null, prefixHash: null })
  }, 180_000)

  afterAll(async () => {
    if (url === undefined) return
    server?.kill()
    await db?.drop()
    await rm(new URL(`../${outDir}`, import.meta.url), { recursive: true, force: true })
  }, 60_000)

  const get = async (path: string): Promise<{ status: number, retryAfter: string | null, html: string }> => {
    const r = await fetch(origin + path, { redirect: 'manual' })
    return { status: r.status, retryAfter: r.headers.get('retry-after'), html: await r.text() }
  }
  // A group of ZBLL, such as the reviewer's; its page reads every alg in the set while rendering.
  const GROUP = '/puzzle/3x3x3/set/ZBLL/5j5kt0ed'
  const readers = ['/set', '/puzzle/3x3x3/set/OLL', () => `/puzzle/3x3x3/set/OLL/${caseId}`, GROUP, '/search?q=R']

  it('serves the pages that read many algs, a group page too, when analysis is current', async () => {
    for (const path of readers) {
      const p = typeof path === 'function' ? path() : path
      const r = await get(p)
      expect(r.status, p).toBe(200)
    }
  })

  it('answers those pages with a 503 and Retry-After when analysis stays out of date, but not an alg\'s own page', async () => {
    await db.sql`update algs set analyzer_version = ${ANALYZER_VERSION - 1}`
    try {
      for (const path of readers) {
        const p = typeof path === 'function' ? path() : path
        const r = await get(p)
        expect(r.status, p).toBe(503)
        expect(Number(r.retryAfter), p).toBeGreaterThan(0)
        expect(r.html, p).toContain(updating.message)
      }
      const own = await get(algPath(SUNE))
      expect(own.status).toBe(200)
      // Only that alg was reanalyzed, by its own page; the other is still stale, so listings still wait.
      const versions = await db.sql<Array<{ canonical: string, v: number }>>`select canonical, analyzer_version as v from algs`
      expect(Object.fromEntries(versions.map((r) => [r.canonical, r.v]))).toEqual({
        [sune.canonical]: ANALYZER_VERSION, [other]: ANALYZER_VERSION - 1
      })
      expect((await get('/puzzle/3x3x3/set/OLL')).status).toBe(503)
    } finally {
      await reanalyzeStale(db.sql)
    }
    expect((await get('/puzzle/3x3x3/set/OLL')).status).toBe(200)
  })

  it('does not end a group page mid-stream', async () => {
    await db.sql`update algs set analyzer_version = ${ANALYZER_VERSION - 1}`
    const r = await get(GROUP)
    await reanalyzeStale(db.sql)
    expect(r.status).toBe(503)
    expect(log).not.toContain('AnalysisPending')
  })
})
