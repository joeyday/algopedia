// Case URLs, links and refused saves as a browser sees them: the production
// build, serving a throwaway schema. Like the other database tests, these run
// only when SEARCH_TEST_DATABASE_URL names a database (see ./test-db).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { SET_ID, SET_PUZZLE_ID } from '../src/lib/analyzer/sets'
import { casePath } from '../src/lib/alg-url'
import { routable } from '../src/lib/case-urls'
import { createAlg } from '../src/lib/server/algs'
import { caseGroupIds, caseIdFor, listedCases } from '../src/lib/server/case-ids'
import { registerPageIds } from '../src/lib/server/page-ids'
import { rebuildAddresses, setCaseAddresses } from '../src/lib/server/case-addresses'
import { findSet } from '../src/lib/server/cases'
import { startSubmit } from '../src/lib/ui/submit-client'
import { seedListedCases, useTestCaseIds } from './case-registry'
import { createTestDb, seedSetsPuzzle, type TestDb } from './test-db'

useTestCaseIds()

const url = process.env.SEARCH_TEST_DATABASE_URL
const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = `node_modules/.cache/algopedia-http-test-${process.pid}`
const SUNE = "R U R' U R U2 R'"

async function freePort (): Promise<number> {
  return await new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => { resolve(typeof address === 'object' && address !== null ? address.port : 0) })
    })
  })
}

describe.skipIf(url === undefined)('case pages over HTTP', () => {
  let db: TestDb
  let server: ChildProcess | undefined
  let origin = ''
  let log = ''
  let sune = { caseId: '', canonical: '' }
  let other = ''
  let third = ''

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'http')
    await seedListedCases(db.sql)
    // Vitest's own settings would make this a development build.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VITE|NODE_ENV$|MODE$|DEV$|PROD$)/.test(k)))
    await promisify(execFile)('npx', ['astro', 'build', '--outDir', outDir], { cwd: root, env: { ...env, ASTRO_TELEMETRY_DISABLED: '1' }, maxBuffer: 1 << 26 })
    const port = await freePort()
    origin = `http://localhost:${port}`
    const target = new URL(url)
    target.searchParams.set('search_path', `${db.schema},public`)
    server = spawn(process.execPath, [`${outDir}/server/entry.mjs`], {
      cwd: root,
      env: { ...env, HOST: 'localhost', PORT: String(port), DATABASE_URL: target.href, IP_HASH_KEY: 'test', EDITING_DISABLED: 'false' }
    })
    server.stderr?.on('data', (d) => { log += String(d) })
    await new Promise<void>((resolve, reject) => {
      server?.stdout?.on('data', (d) => { if (String(d).includes('listening')) resolve() })
      server?.on('exit', () => { reject(new Error(`The server stopped: ${log}`)) })
    })
    const result = await analyze(SUNE)
    if (!result.ok) throw new Error(result.error)
    const caseId = caseIdFor(SET_ID.OLL, result.analysis.sets.find((s) => s.id === SET_ID.OLL)?.caseKey ?? '')
    sune = { caseId, canonical: result.analysis.canonical }
    ;[other = '', third = ''] = (listedCases(SET_ID.OLL) ?? []).map((c) => c.id).filter((id) => id !== caseId)
  }, 180_000)

  beforeEach(async () => {
    await db.sql`truncate revisions, set_pages, algs, case_addresses restart identity cascade`
    await seedSetsPuzzle(db.sql)
  })

  afterAll(async () => {
    if (url === undefined) return
    server?.kill()
    await db.drop()
    await rm(new URL(`../${outDir}`, import.meta.url), { recursive: true, force: true })
  }, 60_000)

  const get = async (path: string): Promise<{ status: number, location: string | null, html: string }> => {
    const r = await fetch(origin + path, { redirect: 'manual' })
    return { status: r.status, location: r.headers.get('location'), html: await r.text() }
  }
  const post = async (path: string, form: Record<string, string>): Promise<{ status: number, location: string | null, html: string }> => {
    const r = await fetch(origin + path, { method: 'POST', redirect: 'manual', headers: { origin }, body: new URLSearchParams(form) })
    return { status: r.status, location: r.headers.get('location'), html: await r.text() }
  }
  /** The ids of a page's revisions, oldest first; `key` is a case or set id. */
  const revisions = async (key: string): Promise<number[]> => (await db.sql<Array<{ id: number }>>`
    select r.id from revisions r left join case_pages c on c.id = r.case_page_id left join set_pages s on s.id = r.set_page_id
    where coalesce(c.case_id, s.set_id) = ${key} order by r.id`).map((r) => r.id)
  const edit = async (path: string, key: string, name: string, aliases: string[], body: string): ReturnType<typeof post> =>
    await post(path, { intent: 'save', base_revision_id: String((await revisions(key)).at(-1) ?? 0), name, aliases: aliases.join('\n'), body, summary: '' })
  const saveSet = async (name: string, aliases: string[] = []): Promise<void> => {
    expect((await edit('/puzzle/3x3x3/set/OLL', SET_ID.OLL, name, aliases, '')).status).toBe(303)
  }
  const saveCase = async (caseId: string, name: string, aliases: string[] = [], body = ''): Promise<string | null> => {
    const r = await edit(`/puzzle/3x3x3/set/OLL/${caseId}`, caseId, name, aliases, body)
    expect(r.status, r.html).toBe(303)
    return r.location
  }
  /** A case named as saves refuse now (its own id), written straight to the database as data from before would be, with the addresses rebuilt from it. */
  const saveLegacyName = async (caseId: string, name: string): Promise<void> => {
    const [page] = await db.sql<Array<{ id: number }>>`select id from case_pages where case_id = ${caseId}`
    await db.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, ${name}, '{}', '', '', 'edit')`
    await db.sql.begin(async (tx) => await rebuildAddresses(tx))
  }
  const restore = async (path: string, key: string, revision: number): ReturnType<typeof post> =>
    await post(path, { intent: 'restore', revision_id: String(revision), base_revision_id: String((await revisions(key)).at(-1) ?? 0) })
  const canonical = (html: string): string | undefined => /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1]
  const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '')
  /** The links on a page to one case, whichever of its URLs they use, without queries. */
  const caseLinks = (html: string, ...forms: string[]): string[] =>
    [...new Set(hrefs(html).map((h) => h.split('?')[0] ?? '').filter((h) => forms.some((f) => h === `/puzzle/3x3x3/set/OLL/${f}`)))]

  /** Every URL segment that opens the Sune case as these tests name it. */
  const everyForm = (): string[] => ['27', 'OLL_27', 'Sune', 'sune', 'oll_27', sune.caseId]

  it('lands a save on the canonical URL, which every form of the URL names', async () => {
    await saveSet('OLL', ['Orientation'])
    expect(await saveCase(sune.caseId, 'OLL 27', ['Sune', 'Orientation fishy'])).toBe('/puzzle/3x3x3/set/OLL/27')
    // The canonical address spelled exactly, its id and each alias's address load in place.
    for (const form of ['27', sune.caseId, 'Sune', 'sune', 'fishy']) {
      for (const set of ['OLL', 'Orientation']) {
        const r = await get(`/puzzle/3x3x3/set/${set}/${form}`)
        expect(r.status, form).toBe(200)
        expect(canonical(r.html), form).toBe('/puzzle/3x3x3/set/OLL/27')
      }
    }
    // A full name or alias that has a short form isn't reached, and it has no former address to redirect from.
    for (const form of ['OLL_27', 'oll_27', 'Orientation_fishy', 'nope']) expect((await get(`/puzzle/3x3x3/set/OLL/${form}`)).status, form).toBe(404)
  })

  it('links the canonical URL from set, alg, submit, search, recent changes and history pages', async () => {
    await createAlgFor(SUNE)
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'], 'zamboni')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'], 'zamboni again')
    const forms = everyForm()
    const slug = encodeURIComponent(SUNE)
    const pages = [
      '/puzzle/3x3x3/set/OLL', algPagePath(), `/submit?alg=${slug}`,
      '/search?q=zamboni', '/recent-changes', '/puzzle/3x3x3/set/OLL/Sune?action=history', `/diff/${(await revisions(sune.caseId)).at(-1) ?? 0}`
    ]
    for (const path of pages) {
      const r = await get(path)
      expect(r.status, path).toBe(200)
      expect(caseLinks(r.html, ...forms), path).toEqual(['/puzzle/3x3x3/set/OLL/27'])
    }
    expect(await get('/search?q=OLL+27')).toMatchObject({ status: 302, location: '/puzzle/3x3x3/set/OLL/27' })
  })

  /** An attribute's value or a URL as the page's HTML spells it, unescaped. */
  const unescapeHtml = (s: string): string => s.replaceAll('&quot;', '"').replaceAll('&#34;', '"').replaceAll('&#39;', "'").replaceAll('&#38;', '&').replaceAll('&amp;', '&')
  const algPagePath = (): string => `/alg/${sune.canonical.replaceAll(' ', '_').replaceAll('′', "'")}`

  it('links the canonical URL from the page of an alg nobody has submitted', async () => {
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'])
    const r = await get(algPagePath())
    expect(r.status).toBe(200)
    expect(caseLinks(r.html, ...everyForm())).toEqual(['/puzzle/3x3x3/set/OLL/27'])
  })

  it('links the canonical URL in what the submit page shows as an alg is typed', async () => {
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'])
    const served = (await get('/submit')).html
    const data = (name: string): string => unescapeHtml(new RegExp(`data-${name}="([^"]*)"`).exec(served)?.[1] ?? '')
    let typed: () => void = () => {}
    const input = { value: '', form: null, addEventListener: (_: string, listener: () => void) => { typed = listener } }
    const out = { innerHTML: '', dataset: { setNames: data('set-names') } }
    const elements: Record<string, object> = { '#alg': input, '#analysis': out, '#actions': { innerHTML: '', hidden: true } }
    const realFetch = fetch
    vi.stubGlobal('fetch', async (path: string) => await realFetch(origin + path))
    vi.stubGlobal('location', new URL(`${origin}/submit`))
    vi.stubGlobal('history', { replaceState: () => {} })
    try {
      startSubmit({ querySelector: (selector: string) => elements[selector] ?? null } as unknown as Document)
      input.value = SUNE
      typed()
      await vi.waitFor(() => { expect(out.innerHTML).toContain('class="sets"') }, { timeout: 10_000 })
      // The analyzer knows a case only by its key, so no case is linked until the server has said which it is.
      expect(out.innerHTML).not.toContain('class="case"')
      await vi.waitFor(() => { expect(caseLinks(out.innerHTML, ...everyForm())).toEqual(['/puzzle/3x3x3/set/OLL/27']) }, { timeout: 10_000 })
      input.value = '' // drops the pending question to the server
      typed()
      await vi.waitFor(() => { expect(out.innerHTML).not.toContain('class="sets"') })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('links a case\'s card on the set page to the canonical URL, heading and diagram both', async () => {
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'])
    const { html } = await get('/puzzle/3x3x3/set/OLL')
    const card = /<h3[^>]*><a href="([^"]*)"[^>]*>OLL 27<\/a><\/h3>\s*<a class="diagram" href="([^"]*)"/.exec(html)
    expect(card?.slice(1)).toEqual(['/puzzle/3x3x3/set/OLL/27', '/puzzle/3x3x3/set/OLL/27'])
  })

  /** The text of a page's headings of one level, tags stripped. */
  const headings = (html: string, level: 1 | 2 | 3): string[] =>
    [...html.matchAll(new RegExp(`<h${level}\\b[^>]*>(.*?)</h${level}>`, 'gs'))].map((m) => (m[1] ?? '').replace(/<[^>]*>/g, ''))
  /** The headings of the groups on a set page, after its own sections. */
  const groupHeadings = (html: string): string[] => headings(html, 2).filter((h) => !['About this set', 'Methods'].includes(h))
  /** The text of a page's breadcrumbs, its links and current page separated by bars. */
  const crumbs = (html: string): string =>
    (/<nav class="crumbs"[^>]*>(.*?)<\/nav>/s.exec(html)?.[1] ?? '').replace(/<span class="sep"[^>]*>.*?<\/span>/g, '').replace(/<[^>]*>/g, '|').replace(/\s+/g, '').replace(/\|+/g, '|')

  it('keeps a space between a case group\'s name and its count', async () => {
    expect(groupHeadings((await get('/puzzle/3x3x3/set/PLL')).html)).toContain('CPLL skip (4)')
    expect(groupHeadings((await get('/puzzle/3x3x3/set/ZBLL/skip')).html)).toContain('COLL skip (4)')
  })

  /** The OCLL case that Sune makes, which is ZBLL's S group. */
  const ocllSune = async (): Promise<string> => {
    const r = await analyze(SUNE)
    if (!r.ok) throw new Error(r.error)
    return caseIdFor(SET_ID.OCLL, r.analysis.sets.find((s) => s.id === SET_ID.OCLL)?.caseKey ?? '')
  }
  const saveOcll = async (caseId: string, name: string, aliases: string[] = []): Promise<void> => {
    const r = await edit(`/puzzle/3x3x3/set/OCLL/${caseId}`, caseId, name, aliases, '')
    expect(r.status, r.html).toBe(303)
  }

  it('links a set to its group pages and a group page to its sections of cases', async () => {
    await saveOcll(await ocllSune(), 'S', ['Sune'])
    const zbll = await get('/puzzle/3x3x3/set/ZBLL')
    expect(zbll.status).toBe(200)
    expect(groupHeadings(zbll.html)).toHaveLength(8)
    expect(groupHeadings(zbll.html)).toContain('S')
    expect(zbll.html.match(/class="diagram"/g)).toHaveLength(8)
    expect(zbll.html).not.toContain('<h3')
    expect(hrefs(zbll.html)).toContain('/puzzle/3x3x3/set/ZBLL/S')
    expect(hrefs(zbll.html)).toContain('/puzzle/3x3x3/set/ZBLL/skip')
    expect(zbll.html).toContain('72 cases')

    const group = await get('/puzzle/3x3x3/set/ZBLL/S')
    expect(group.status).toBe(200)
    expect(headings(group.html, 1)).toEqual(['ZBLL: S'])
    expect(group.html).toContain('72 cases')
    expect(groupHeadings(group.html)).toHaveLength(6)
    expect(groupHeadings(group.html).every((h) => h.endsWith(' (12)'))).toBe(true)
    expect(group.html).not.toContain('action=edit')
    expect(group.html).not.toContain('action=history')
    expect(canonical(group.html)).toBe('/puzzle/3x3x3/set/ZBLL/S')
  })

  it('opens a group at anything that opens its grouping case, with that case\'s canonical links and redirects', async () => {
    const sune = await ocllSune()
    expect((await edit('/puzzle/3x3x3/set/OCLL', SET_ID.OCLL, 'OCLL', [], '')).status).toBe(303)
    await saveOcll(sune, 'OCLL S', ['Sune'])
    expect(canonical((await get('/puzzle/3x3x3/set/OCLL/S')).html)).toBe('/puzzle/3x3x3/set/OCLL/S')
    for (const form of ['S', sune, 'Sune']) {
      const r = await get(`/puzzle/3x3x3/set/ZBLL/${form}`)
      expect(r.status, form).toBe(200)
      expect(canonical(r.html), form).toBe('/puzzle/3x3x3/set/ZBLL/S')
    }
    expect(await get('/puzzle/3x3x3/set/ZBLL/s')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/ZBLL/S' })
    // The full name has a short form, so as for a case it isn't reached.
    expect((await get('/puzzle/3x3x3/set/ZBLL/OCLL_S')).status).toBe(404)
    expect(await get('/puzzle/3x3x3/set/Zbll/S')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/ZBLL/S' })
    await saveOcll(sune, 'OCLL Sune')
    expect(await get('/puzzle/3x3x3/set/ZBLL/S')).toMatchObject({ status: 302, location: '/puzzle/3x3x3/set/ZBLL/Sune' })
    expect((await get('/puzzle/3x3x3/set/ZBLL/Sune')).status).toBe(200)
    expect((await get('/puzzle/3x3x3/set/ZBLL/nope')).status).toBe(404)
    expect((await get('/puzzle/3x3x3/set/ZBLL/Sune/x')).status).toBe(404)
    // A set with one level of grouping has no group pages.
    expect((await get('/puzzle/3x3x3/set/PLL/CPLL_skip')).status).toBe(404)
  })

  it('redirects a HEAD request as it does a GET', async () => {
    const head = async (path: string): Promise<{ status: number, location: string | null }> => {
      const r = await fetch(origin + path, { method: 'HEAD', redirect: 'manual' })
      return { status: r.status, location: r.headers.get('location') }
    }
    for (const [path, status, location] of [
      ['/puzzle/3x3x3/set/ZBLS?page=1', 301, '/puzzle/3x3x3/set/ZBLS'],
      ['/puzzle/3x3x3/set/ZBLL/Skip', 301, '/puzzle/3x3x3/set/ZBLL/skip'],
      ['/puzzle/3x3x3/set/Zbll/skip', 301, '/puzzle/3x3x3/set/ZBLL/skip'],
      ['/puzzle/3x3x3/set/Zbll/skip/x', 301, '/puzzle/3x3x3/set/ZBLL/skip/x']
    ] as const) {
      expect(await head(path), path).toEqual({ status, location })
      expect(await get(path), path).toMatchObject({ status, location })
    }
  })

  /** A ZBLL case in OCLL's Sune (S) group, and the T-perm's ZBLL case, which is in the skip group. */
  const zbllCases = async (): Promise<{ inS: string, skipped: string, tperm: string, tpermCanonical: string }> => {
    const sune = await ocllSune()
    const inS = [...caseGroupIds(SET_ID.ZBLL, SET_ID.OCLL)].find(([, g]) => g === sune)?.[0] ?? ''
    const r = await analyze("R U R' U' R' F R2 U' R' U' R U R' F'")
    if (!r.ok) throw new Error(r.error)
    const skipped = caseIdFor(SET_ID.ZBLL, r.analysis.sets.find((x) => x.id === SET_ID.ZBLL)?.caseKey ?? '')
    return { inS, skipped, tperm: SUNE, tpermCanonical: r.analysis.canonical }
  }
  const saveZbll = async (caseId: string, name: string, aliases: string[] = [], body = ''): Promise<{ status: number, location: string | null, html: string }> =>
    await edit(`/puzzle/3x3x3/set/ZBLL/${caseId}`, caseId, name, aliases, body)

  it('puts a case below its groups: the canonical path, its aliases and its id, each with its redirects', async () => {
    const { inS } = await zbllCases()
    expect((await edit('/puzzle/3x3x3/set/OCLL', SET_ID.OCLL, 'OCLL', [], '')).status).toBe(303)
    expect((await edit('/puzzle/3x3x3/set/ZBLL', SET_ID.ZBLL, 'ZBLL', [], '')).status).toBe(303)
    await saveOcll(await ocllSune(), 'OCLL S', ['Sune'])
    const saved = await saveZbll(inS, 'ZBLL S23', ['Sune 24'])
    expect(saved.status, saved.html).toBe(303)
    expect(saved.location).toBe('/puzzle/3x3x3/set/ZBLL/S/23')
    // Loaded in place, with the canonical path as the canonical link.
    for (const path of ['S/23', 'S/24', inS, `S/${inS}`]) {
      const r = await get(`/puzzle/3x3x3/set/ZBLL/${path}`)
      expect(r.status, path).toBe(200)
      expect(canonical(r.html), path).toBe('/puzzle/3x3x3/set/ZBLL/S/23')
    }
    expect(crumbs((await get('/puzzle/3x3x3/set/ZBLL/S/23')).html)).toBe('|3×3×3|ZBLL|OCLLS|ZBLLS23|')
    // Another spelling, or a path through the group by another name, redirects for good.
    for (const path of ['s/23', 'Sune/23', `${inS.toUpperCase()}`]) {
      const r = await get(`/puzzle/3x3x3/set/ZBLL/${path}`)
      expect(r.status, path).toBe(path === inS.toUpperCase() ? 200 : 301)
    }
    expect(await get('/puzzle/3x3x3/set/ZBLL/s/23?action=history')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/ZBLL/S/23?action=history' })
    expect(await get('/puzzle/3x3x3/set/Zbll/S/23')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/ZBLL/S/23' })
    // Nothing else reaches it: not its full name, nor a flat path, nor another group.
    for (const path of ['S23', '23', 'ZBLL_S23', 'S/ZBLL_S23', 'T/23', 'S/23/x', 'skip/23']) expect((await get(`/puzzle/3x3x3/set/ZBLL/${path}`)).status, path).toBe(404)
    // Its forms post to its id, under its set's id, which never change.
    const form = (await get('/puzzle/3x3x3/set/ZBLL/S/23?action=edit')).html
    expect(form).toContain(`<form method="post" action="/puzzle/${SET_PUZZLE_ID}/set/${SET_ID.ZBLL}/${inS}"`)
    // A group page links to it, and the group's path to the group.
    expect(hrefs((await get('/puzzle/3x3x3/set/ZBLL/S')).html)).toContain('/puzzle/3x3x3/set/ZBLL/S/23')
  })

  it('renames the paths below a group along with its grouping case, and redirects the old ones for a while', async () => {
    const { inS } = await zbllCases()
    const sune = await ocllSune()
    await edit('/puzzle/3x3x3/set/OCLL', SET_ID.OCLL, 'OCLL', [], '')
    await edit('/puzzle/3x3x3/set/ZBLL', SET_ID.ZBLL, 'ZBLL', [], '')
    await saveOcll(sune, 'OCLL S')
    await saveZbll(inS, 'ZBLL S23')
    expect((await get('/puzzle/3x3x3/set/ZBLL/S/23')).status).toBe(200)
    await saveOcll(sune, 'OCLL Sune')
    expect(await get('/puzzle/3x3x3/set/ZBLL/S/23')).toMatchObject({ status: 302, location: '/puzzle/3x3x3/set/ZBLL/Sune/S23' })
    expect(await get('/puzzle/3x3x3/set/ZBLL/Sune/23')).toMatchObject({ status: 404 })
    expect((await get('/puzzle/3x3x3/set/ZBLL/Sune/S23')).status).toBe(200)
    expect(await get(`/puzzle/3x3x3/set/ZBLL/Sune/${inS}?action=history`)).toMatchObject({ status: 200 })
  })

  it('refuses a rename of a grouping case that would clash, and keeps every path as it was', async () => {
    const { inS } = await zbllCases()
    const sune = await ocllSune()
    await edit('/puzzle/3x3x3/set/ZBLL', SET_ID.ZBLL, 'ZBLL', [], '')
    const second = (listedCases(SET_ID.ZBLL) ?? []).map((c) => c.id).filter((id) => caseGroupIds(SET_ID.ZBLL, SET_ID.OCLL).get(id) === sune && id !== inS)[0] ?? ''
    await saveOcll(sune, 'S')
    await saveZbll(inS, 'S 5')
    await saveZbll(second, 'Z 5')
    const before = await revisions(sune)
    const r = await edit(`/puzzle/3x3x3/set/OCLL/${sune}`, sune, 'S', ['Z'], '')
    expect(r.status).toBe(400)
    expect(r.html).toContain('that would give two cases the same address')
    expect(r.html).toContain('href="/puzzle/3x3x3/set/ZBLL/S/5"')
    expect(await revisions(sune)).toEqual(before)
    expect((await get('/puzzle/3x3x3/set/ZBLL/S/5')).status).toBe(200)
  })

  it('links the canonical path from group, case, search, recent changes and alg pages', async () => {
    const { inS, skipped, tpermCanonical } = await zbllCases()
    await createAlgFor("R U R' U' R' F R2 U' R' U' R U R' F'")
    await edit('/puzzle/3x3x3/set/OCLL', SET_ID.OCLL, 'OCLL', [], '')
    await edit('/puzzle/3x3x3/set/ZBLL', SET_ID.ZBLL, 'ZBLL', [], '')
    await saveOcll(await ocllSune(), 'OCLL S')
    await saveZbll(inS, 'ZBLL S23', [], 'zamboni')
    await saveZbll(skipped, 'ZBLL T7')
    const links = (html: string, id: string): string[] => [...new Set(hrefs(html).map((h) => h.split('?')[0] ?? '').filter((h) => h.startsWith('/puzzle/3x3x3/set/ZBLL/') && h.endsWith(`/${id}`)))]
    const zbllLinks = (html: string): string[] => [...new Set(hrefs(html).map((h) => h.split('?')[0] ?? '').filter((h) => h.startsWith('/puzzle/3x3x3/set/ZBLL/') && h.split('/').length > 6))]
    expect(zbllLinks((await get('/puzzle/3x3x3/set/ZBLL/S')).html).filter((h) => h.endsWith('/23'))).toEqual(['/puzzle/3x3x3/set/ZBLL/S/23'])
    expect(zbllLinks((await get('/search?q=zamboni')).html)).toEqual(['/puzzle/3x3x3/set/ZBLL/S/23'])
    expect(zbllLinks((await get('/recent-changes')).html).sort()).toEqual(['/puzzle/3x3x3/set/ZBLL/S/23', '/puzzle/3x3x3/set/ZBLL/skip/T7'])
    expect(zbllLinks((await get('/puzzle/3x3x3/set/ZBLL/S/23?action=history')).html)).toEqual(['/puzzle/3x3x3/set/ZBLL/S/23'])
    expect(zbllLinks((await get(`/alg/${tpermCanonical.replaceAll(' ', '_').replaceAll('′', "'")}`)).html)).toEqual(['/puzzle/3x3x3/set/ZBLL/skip/T7'])
    expect(links((await get('/puzzle/3x3x3/set/ZBLL/skip/T7')).html, skipped)).toEqual([])
    expect(canonical((await get('/puzzle/3x3x3/set/ZBLL/skip/T7')).html)).toBe('/puzzle/3x3x3/set/ZBLL/skip/T7')
    expect(crumbs((await get('/puzzle/3x3x3/set/ZBLL/skip/T7')).html)).toBe('|3×3×3|ZBLL|OCLLskip|ZBLLT7|')
  })

  it('routes the names it calls routable below a group too', async () => {
    const { skipped } = await zbllCases()
    await edit('/puzzle/3x3x3/set/ZBLL', SET_ID.ZBLL, 'ZBLL', [], '')
    const opens = async (path: string): Promise<boolean> => {
      const r = await get(path)
      return r.status === 200 && new RegExp(`<code[^>]*>${skipped}</code>`).test(r.html) && canonical(r.html) !== undefined
    }
    const results: string[] = []
    for (const awkward of AWKWARD) {
      await db.sql`delete from revisions where case_page_id is not null`
      const [casePage] = await db.sql<Array<{ id: number }>>`select id from case_pages where case_id = ${skipped}`
      await db.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) values (${casePage?.id ?? 0}, ${awkward}, '{}', '', '', 'edit')`
      await db.sql.begin(async (tx) => await rebuildAddresses(tx))
      if (await opens(casePath('/puzzle/3x3x3', 'ZBLL', skipped, '', `skip/${awkward}`)) !== routable(awkward)) results.push(awkward)
    }
    expect(results).toEqual([])
  }, 60_000)

  it('serves the skip group at /skip, and a case id still opens its case', async () => {
    const skip = await get('/puzzle/3x3x3/set/ZBLL/skip')
    expect(skip.status).toBe(200)
    expect(headings(skip.html, 1)).toEqual(['ZBLL: OCLL skip'])
    expect(groupHeadings(skip.html)).toHaveLength(3)
    expect(await get('/puzzle/3x3x3/set/ZBLL/Skip')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/ZBLL/skip' })
    const [zbllCase = ''] = listedCases(SET_ID.ZBLL)?.map((c) => c.id) ?? []
    const r = await get(`/puzzle/3x3x3/set/ZBLL/${zbllCase}`)
    expect(r.status).toBe(200)
    expect(headings(r.html, 1)[0]).toContain(zbllCase)
  })

  it('shows breadcrumbs of the set, each group page above and the page itself', async () => {
    const sune = await ocllSune()
    await saveOcll(sune, 'S')
    expect(crumbs((await get('/puzzle/3x3x3/set/ZBLL/S')).html)).toBe('|3×3×3|ZBLL|S|')
    const inS = [...caseGroupIds(SET_ID.ZBLL, SET_ID.OCLL)].find(([, g]) => g === sune)?.[0] ?? ''
    const r = await get(`/puzzle/3x3x3/set/ZBLL/${inS}`)
    expect(crumbs(r.html)).toBe(`|3×3×3|ZBLL|S|ZBLLcase${inS}|`)
    expect(hrefs(r.html)).toContain('/puzzle/3x3x3/set/ZBLL/S')
    // PLL's CPLL groups are sections, not pages, so they're no level.
    expect(crumbs((await get(`/puzzle/3x3x3/set/OLL/${other}`)).html)).toBe(`|3×3×3|OLL|OLLcase${other}|`)
  })

  it('splits a long ungrouped set into pages that link to each other', async () => {
    const page = async (n: number): ReturnType<typeof get> => await get(n === 1 ? '/puzzle/3x3x3/set/ZBLS' : `/puzzle/3x3x3/set/ZBLS?page=${n}`)
    const sizes: number[] = []
    for (const n of [1, 2, 3, 4]) {
      const r = await page(n)
      expect(r.status, `page ${n}`).toBe(200)
      sizes.push(headings(r.html, 3).length)
      expect(canonical(r.html)).toBe(n === 1 ? '/puzzle/3x3x3/set/ZBLS' : `/puzzle/3x3x3/set/ZBLS?page=${n}`)
      // Each page links to every page, above and below its cases.
      const links = hrefs(r.html).filter((h) => h === '/puzzle/3x3x3/set/ZBLS' || h.startsWith('/puzzle/3x3x3/set/ZBLS?page='))
      expect([...new Set(links)].sort()).toEqual(['/puzzle/3x3x3/set/ZBLS', '/puzzle/3x3x3/set/ZBLS?page=2', '/puzzle/3x3x3/set/ZBLS?page=3', '/puzzle/3x3x3/set/ZBLS?page=4'])
    }
    expect(sizes).toEqual([84, 84, 84, 50])
    expect(await get('/puzzle/3x3x3/set/ZBLS?page=1')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/ZBLS' })
    for (const bad of ['5', '0', '-1', 'x', '2.5', '02', '']) expect((await get(`/puzzle/3x3x3/set/ZBLS?page=${bad}`)).status, bad).toBe(404)
    // Short sets and grouped sets are one page.
    expect((await get('/puzzle/3x3x3/set/OLL?page=2')).status).toBe(404)
    expect((await get('/puzzle/3x3x3/set/ZBLL?page=2')).status).toBe(404)
    expect((await get('/puzzle/3x3x3/set/OLL?page=1')).location).toBe('/puzzle/3x3x3/set/OLL')
  })

  // Names whose URLs Astro treats specially, each tried as a full name and after the set's name.
  const AWKWARD = [
    '.html', '.html.html', '.html.html.html', '.html.html.html.html', 'x.html', 'index.html', 'index.html.html', '.index.html', '.HTML', '.htm', '..html',
    '%2Ehtml', '%2ehtml', '%252Ehtml', '.%68tml', '%2Ehtml.html', '%2e', '%2E%2E', '%2F', 'a%2Fb', 'a\\b', '\\', '%5C', '%', '100%', '%zz', '%FF', '%C3%A9',
    '%20', '?', '#', '%23', '&', '+', ';', 'é', '404.html', 'favicon.ico', `%${'25'.repeat(8)}41`, `%${'25'.repeat(15)}41`
  ]

  it('routes exactly the names it calls routable, and every canonical URL back to its case', async () => {
    // The set has no name here, so a case's whole name is its address.
    const showsCase = (html: string): boolean => new RegExp(`<code[^>]*>${other}</code>`).test(html)
    const opens = async (path: string): Promise<boolean> => {
      const r = await get(path)
      const named = /<link rel="canonical" href="([^"]*)"/.exec(r.html)?.[1]
      return r.status === 200 && showsCase(r.html) && named !== undefined
    }
    for (const awkward of AWKWARD) {
      for (const name of [awkward, `OLL ${awkward}`]) {
        await db.sql`delete from revisions where case_page_id is not null`
        // Written straight to the database, so that names the site refuses are tried too.
        const [casePage] = await db.sql<Array<{ id: number }>>`select id from case_pages where case_id = ${other}`
        await db.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) values (${casePage?.id ?? 0}, ${name}, '{}', '', '', 'edit')`
        await db.sql.begin(async (tx) => await rebuildAddresses(tx))
        expect(await opens(casePath('/puzzle/3x3x3', 'OLL', other, '', name)), `full name ${name}`).toBe(routable(name))
        if (!routable(name)) continue
        const canonicalUrl = casePath('/puzzle/3x3x3', 'OLL', other, '', (await setCaseAddresses(db.sql, findSet(SET_ID.OLL) ?? (() => { throw new Error('No OLL.') })())).get(other))
        const r = await get(canonicalUrl)
        expect(r.status, canonicalUrl).toBe(200)
        expect(unescapeHtml(canonical(r.html) ?? ''), name).toBe(canonicalUrl)
        expect(showsCase(r.html), name).toBe(true)
      }
    }
  }, 60_000)

  it('saves a name with an encoded ".html" after the set\'s name at a URL that works', async () => {
    await saveSet('OLL')
    const location = await saveCase(other, 'OLL %2Ehtml')
    expect(location).toBe('/puzzle/3x3x3/set/OLL/%252Ehtml')
    expect((await get(location ?? '')).status).toBe(200)
  })

  describe('revision links', () => {
    const algRevisions = async (): Promise<number[]> => (await db.sql<Array<{ id: number }>>`select id from revisions where alg_id is not null order by id`).map((r) => r.id)
    const methodRevisions = async (): Promise<number[]> => (await db.sql<Array<{ id: number }>>`select id from revisions where method_id is not null order by id`).map((r) => r.id)
    const saveAlgBody = async (body: string): Promise<void> => {
      const alg = await algPageId()
      const base = (await algRevisions()).at(-1) ?? 0
      expect((await post(`/alg/${alg}?action=edit`, { intent: 'save', base_revision_id: String(base), body, summary: '' })).status).toBe(303)
    }
    const saveMethod = async (id: string, name: string, body: string): Promise<void> => {
      const base = (await methodRevisions()).at(-1) ?? 0
      expect((await post(`/puzzle/3x3x3/method/${id}?action=edit`, { intent: 'save', base_revision_id: String(base), puzzle: SET_PUZZLE_ID, name, aliases: '', set: SET_ID.OLL, body, summary: '' })).status).toBe(303)
    }

    it('shows each kind of page\'s revision and diff at /revision/<id> and /diff/<id>, linked to the page and its history', async () => {
      await createAlgFor(SUNE)
      await saveAlgBody('alg first words')
      await saveAlgBody('alg second words')
      expect((await edit('/puzzle/3x3x3/set/OLL', SET_ID.OLL, 'OLL', [], 'set first words')).status).toBe(303)
      expect((await edit('/puzzle/3x3x3/set/OLL', SET_ID.OLL, 'OLL', ['Orientation'], 'set second words')).status).toBe(303)
      await saveCase(sune.caseId, 'OLL 27', ['Sune'], 'case first words')
      await saveCase(sune.caseId, 'OLL 27', ['Sune'], 'case second words')
      expect((await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.OLL, body: '', summary: '' })).status).toBe(303)
      const methodId = await methodPageId('CFOP')
      await saveMethod(methodId, 'CFOP', 'method first words')
      await saveMethod(methodId, 'CFOP', 'method second words')
      const cases = [
        { what: 'alg', ids: await algRevisions(), page: algPagePath(), words: 'alg' },
        { what: 'set', ids: await revisions(SET_ID.OLL), page: '/puzzle/3x3x3/set/OLL', words: 'set' },
        { what: 'case', ids: await revisions(sune.caseId), page: '/puzzle/3x3x3/set/OLL/27', words: 'case' },
        { what: 'method', ids: await methodRevisions(), page: '/puzzle/3x3x3/method/CFOP', words: 'method' }
      ]
      for (const { what, ids, page, words } of cases) {
        const old = ids.at(-2) ?? 0
        const latest = ids.at(-1) ?? 0
        const revision = await get(`/revision/${old}`)
        expect(revision.status, what).toBe(200)
        expect(canonical(revision.html), what).toBe(`/revision/${old}`)
        expect(revision.html, what).toContain(`Revision ${old},`)
        if (words !== '') expect(revision.html, what).toContain(`${words} first words`)
        expect(hrefs(revision.html), what).toContain(`/diff/${old}`)
        expect(hrefs(revision.html), what).toContain(page)
        expect(hrefs(revision.html), what).toContain(`${page}?action=history`)
        const diff = await get(`/diff/${latest}`)
        expect(diff.status, what).toBe(200)
        expect(canonical(diff.html), what).toBe(`/diff/${latest}`)
        expect(diff.html, what).toContain(`Revision ${latest},`)
        expect(hrefs(diff.html), what).toContain(`/revision/${latest}`)
        expect(hrefs(diff.html), what).toContain(`${page}?action=history`)
        if (words !== '') expect(diff.html, what).toMatch(/<(ins|del)[ >]/)
        // The page's own history and recent changes link the same URLs.
        const history = await get(`${page}?action=history`)
        expect(hrefs(history.html), what).toContain(`/diff/${old}`)
        expect(history.html, what).not.toMatch(/[?&;]diff=/)
        expect(hrefs((await get('/recent-changes')).html), what).toContain(`/diff/${latest}`)
      }
      expect((await get('/recent-changes')).html).not.toMatch(/[?&;](diff|oldid)=/)
    })

    it('reaches a revision of a renamed page, and not the page that has taken its old name', async () => {
      await saveSet('OLL')
      await saveCase(sune.caseId, 'OLL 27', [], 'sune words')
      const [first = 0] = await revisions(sune.caseId)
      await saveCase(sune.caseId, 'Renamed', [], 'renamed words')
      await saveCase(other, 'OLL 27', [], 'other words')
      const [otherFirst = 0] = await revisions(other)
      const old = await get(`/revision/${first}`)
      expect(old.status).toBe(200)
      expect(old.html).toContain('sune words')
      expect(old.html).not.toContain('other words')
      expect(old.html).toContain(sune.caseId)
      expect(hrefs(old.html)).toContain('/puzzle/3x3x3/set/OLL/Renamed?action=history')
      const oll = findSet(SET_ID.OLL)
      const taken = await get(`/revision/${otherFirst}`)
      expect(taken.status).toBe(200)
      expect(taken.html).toContain('other words')
      expect(hrefs(taken.html).filter((h) => h.endsWith('?action=history'))).toEqual([`${casePath('/puzzle/3x3x3', 'OLL', other, '', oll === undefined ? '' : (await setCaseAddresses(db.sql, oll)).get(other))}?action=history`])
      expect((await get(`/diff/${first}`)).status).toBe(200)
    })

    it('answers an id that is not a revision, or not a number, with a 404', async () => {
      await saveSet('OLL')
      const [first = 0] = await revisions(SET_ID.OLL)
      expect((await get(`/revision/${first}`)).status).toBe(200)
      for (const id of [String(first + 1000), '0', '-1', '1.5', 'abc', '1e2', '0' + String(first), '99999999999999999999', '%20', '%2531', '%252531']) {
        expect((await get(`/revision/${id}`)).status, `/revision/${id}`).toBe(404)
        expect((await get(`/diff/${id}`)).status, `/diff/${id}`).toBe(404)
      }
    })

    it('no longer treats ?oldid or ?diff on a page as a revision view', async () => {
      await createAlgFor(SUNE)
      await saveAlgBody('alg first words')
      await saveSet('OLL')
      await saveCase(sune.caseId, 'OLL 27', [], 'case words')
      expect((await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.OLL, body: '', summary: '' })).status).toBe(303)
      const [algRev = 0] = await algRevisions()
      const [setRev = 0] = await revisions(SET_ID.OLL)
      const [caseRev = 0] = await revisions(sune.caseId)
      const [methodRev = 0] = await methodRevisions()
      for (const [path, id] of [[algPagePath(), algRev], ['/puzzle/3x3x3/set/OLL', setRev], ['/puzzle/3x3x3/set/OLL/27', caseRev], ['/puzzle/3x3x3/method/CFOP', methodRev]] as const) {
        for (const key of ['oldid', 'diff']) {
          const r = await get(`${path}?${key}=${id}`)
          expect(r.status, path).toBe(200)
          expect(r.html, path).not.toContain(`Revision ${id},`)
        }
      }
    })

    it('restores an old revision from its page', async () => {
      await createAlgFor(SUNE)
      await saveAlgBody('alg first words')
      await saveAlgBody('alg second words')
      const ids = await algRevisions()
      const old = ids.at(-2) ?? 0
      const latest = ids.at(-1) ?? 0
      const view = await get(`/revision/${old}`)
      const alg = await algPageId()
      expect(view.html).toContain(`action="/alg/${alg}?action=history"`)
      expect(view.html).toContain(`name="revision_id" value="${old}"`)
      expect((await get(`/revision/${latest}`)).html).not.toContain('name="intent" value="restore"')
      const r = await post(`/alg/${alg}?action=history`, { intent: 'restore', revision_id: String(old), base_revision_id: String(latest) })
      expect(r.status, r.html).toBe(303)
      expect((await db.sql<Array<{ body: string }>>`select body from revisions where alg_id is not null order by id desc limit 1`)[0]?.body).toBe('alg first words')
    })
  })

  const createAlgFor = async (text: string): Promise<void> => {
    const r = await analyze(text)
    if (!r.ok) throw new Error(r.error)
    await createAlg(db.sql, r.analysis, { ipHash: null, prefixHash: null })
  }

  it('redirects former URLs and restores a case to its canonical history', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(other, 'OLL 4')
    expect(await get('/puzzle/3x3x3/set/OLL/1?action=history')).toMatchObject({ status: 302, location: '/puzzle/3x3x3/set/OLL/4?action=history' })
    const [first = 0] = await revisions(other)
    expect(await restore(`/puzzle/3x3x3/set/OLL/${other}?action=history`, other, first)).toMatchObject({ status: 303, location: '/puzzle/3x3x3/set/OLL/1?action=history' })
  })

  it('refuses to restore a case to a name that would now clash', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(other, 'OLL 4')
    await saveCase(third, '1')
    const before = await revisions(other)
    const r = await restore(`/puzzle/3x3x3/set/OLL/${other}?action=history`, other, before[0] ?? 0)
    expect(r.status).toBe(400)
    expect(r.html).toContain('<a href="/puzzle/3x3x3/set/OLL/1">1</a>')
    expect(await revisions(other)).toEqual(before)
  })

  it('refuses to restore a set to names that would now clash', async () => {
    await saveSet('OLL', ['Orient'])
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(third, 'Orient 1')
    const before = await revisions(SET_ID.OLL)
    const r = await restore('/puzzle/3x3x3/set/OLL?action=history', SET_ID.OLL, before[0] ?? 0)
    expect(r.status).toBe(400)
    expect(r.html).toContain('<a href="/puzzle/3x3x3/set/OLL/1">OLL 1</a>')
    expect(r.html).toContain('<a href="/puzzle/3x3x3/set/OLL/Orient_1">Orient 1</a>')
    expect(await revisions(SET_ID.OLL)).toEqual(before)
  })

  it('refuses set names that would hide a short form behind another case\'s name or id', async () => {
    await saveCase(other, 'OLL 1', [`New ${third}`])
    await saveCase(third, '1')
    for (const name of ['OLL', 'New']) {
      const r = await edit('/puzzle/3x3x3/set/OLL', SET_ID.OLL, name, [], '')
      expect(r.status, name).toBe(400)
      expect(r.html, name).toContain('role="alert"')
    }
    expect(await revisions(SET_ID.OLL)).toEqual([])
  })

  it('serves a short form to the case a set\'s new name gives it, straight after a swap', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(third, 'Orient 1')
    await saveSet('Orient')
    const r = await get('/puzzle/3x3x3/set/OLL/1')
    expect(r.status).toBe(200)
    expect(canonical(r.html)).toBe('/puzzle/3x3x3/set/Orient/1') // the set is called Orient now, and its old name still gets here
    expect(r.html).toMatch(/<h1[^>]*>Orient 1<\/h1>/)
  })

  it('reads an alias that is the canonical short form in another spelling as that address', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL Big Fish', ['big fish'])
    expect((await get('/puzzle/3x3x3/set/OLL/Big_Fish')).status).toBe(200)
    expect(await get('/puzzle/3x3x3/set/OLL/big_fish')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/OLL/Big_Fish' })
    expect((await get('/puzzle/3x3x3/set/OLL/oll_big_fish')).status).toBe(404)
  })

  it('saves a name whose rest is ".html" at a URL that works', async () => {
    await saveSet('OLL')
    const location = await saveCase(other, 'OLL .html')
    expect(location).toBe('/puzzle/3x3x3/set/OLL/.html')
    const r = await get(location ?? '')
    expect(r.status).toBe(200)
    expect(canonical(r.html)).toBe(location)
  })

  it('opens the case with an id however it is capitalized, over a short form left from before', async () => {
    await saveCase(other, `Fresh ${third.toUpperCase()}`)
    await registerPageIds(db.sql, 'set', [SET_ID.OLL])
    const [page] = await db.sql<Array<{ id: number }>>`insert into set_pages (set_id) values (${SET_ID.OLL}) returning id`
    await db.sql`insert into revisions (set_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, 'Fresh', '{}', '', '', 'edit')`
    // The row an older save would have left: the other case's address is the third's id.
    await db.sql`delete from case_addresses`
    await db.sql`insert into case_addresses (set_id, key, case_id, spelling, is_current, is_canonical) values (${SET_ID.OLL}, ${third}, ${other}, ${third.toUpperCase()}, true, true)`
    for (const spelling of [third, third.toUpperCase()]) {
      const r = await get(`/puzzle/3x3x3/set/OLL/${spelling}`)
      expect(r.status, spelling).toBe(200)
      expect(canonical(r.html), spelling).toBe(`/puzzle/3x3x3/set/Fresh/${third}`)
    }
  })

  it('opens a case by its own id after it was named that and the name cleared, with no redirect (F3)', async () => {
    await saveSet('OLL')
    await saveLegacyName(other, other)
    expect((await get(`/puzzle/3x3x3/set/OLL/${other}`)).status).toBe(200)
    await saveCase(other, '')
    for (const spelling of [other, other.toUpperCase()]) {
      const r = await get(`/puzzle/3x3x3/set/OLL/${spelling}`)
      expect(r.status, spelling).toBe(200)
      expect(canonical(r.html), spelling).toBe(`/puzzle/3x3x3/set/OLL/${other}`)
    }
    expect((await get(`/puzzle/3x3x3/set/OLL/${other}?action=history`)).status).toBe(200)
  })

  it('links every case under a group with no name, or one named Skip, to a page that loads (F1)', async () => {
    const { inS } = await zbllCases()
    const sune = await ocllSune()
    await edit('/puzzle/3x3x3/set/ZBLL', SET_ID.ZBLL, 'ZBLL', [], '')
    for (const grouping of [null, 'Skip']) {
      if (grouping !== null) await saveOcll(sune, grouping)
      const page = await get(`/puzzle/3x3x3/set/ZBLL/${sune}`)
      expect(page.status, String(grouping)).toBe(200)
      const links = [...new Set(hrefs(page.html).filter((h) => h.startsWith(`/puzzle/3x3x3/set/ZBLL/${sune}/`)))]
      expect(links.length, String(grouping)).toBe(72)
      for (const link of links) {
        const r = await get(link)
        expect(r.status, link).toBe(200)
        expect(canonical(r.html), link).toBe(link)
      }
      // A named case under the group loads as well.
      const named = await saveZbll(inS, 'ZBLL 15')
      expect(named.location, String(grouping)).toBe(`/puzzle/3x3x3/set/ZBLL/${sune}/15`)
      expect((await get(`/puzzle/3x3x3/set/ZBLL/${sune}/15`)).status).toBe(200)
      await saveZbll(inS, `ZBLL ${grouping ?? 'x'}`)
    }
  })

  /** The text of every script a page loads, following what each imports. */
  const scriptsOf = async (html: string): Promise<string> => {
    const texts: string[] = [...html.matchAll(/<script\b[^>]*>(.*?)<\/script>/gs)].map((m) => m[1] ?? '')
    const seen = new Set<string>()
    const queue = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+\.js)"/g)].map((m) => m[1] ?? '')
    texts.forEach((text) => queue.push(...imports(text, '/_astro/')))
    for (const path of queue) {
      if (seen.has(path)) continue
      seen.add(path)
      const text = await (await fetch(origin + path)).text()
      texts.push(text)
      queue.push(...imports(text, path))
    }
    return texts.join('\n')
  }
  const imports = (text: string, from: string): string[] =>
    [...text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+\.js)["']/g)].map((m) => new URL(m[1] ?? '', new URL(from, origin)).pathname)
  /** What only the Markdown renderer's code has in it. */
  const RENDERER = 'ugc nofollow'
  /** A page's preview, from its frame to the fields that end the form. */
  const previewOf = (html: string): string => /<section class="preview"[\s\S]*?<div class="save-fields"/.exec(html)?.[0] ?? ''
  const prose = (html: string): string => /<div class="prose"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ''

  it('previews each kind of page between its fields and the summary, and only edit pages get the renderer', async () => {
    await createAlgFor(SUNE)
    const created = await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.OLL, body: '', summary: '' })
    expect(created.status, created.html).toBe(303)
    for (const path of [algPagePath(), '/puzzle/3x3x3/set/OLL', `/puzzle/3x3x3/set/OLL/${sune.caseId}`, '/puzzle/3x3x3/method/CFOP']) {
      const view = await get(path)
      expect(view.status, path).toBe(200)
      expect(view.html, path).not.toContain('class="preview"')
      expect(await scriptsOf(view.html), path).not.toContain(RENDERER)

      const edit = await get(`${path}?action=edit`)
      expect(edit.status, path).toBe(200)
      const preview = previewOf(edit.html)
      expect(preview, path).toContain('The preview needs JavaScript.')
      expect(edit.html.indexOf('name="body"'), path).toBeLessThan(edit.html.indexOf(preview))
      expect(edit.html.indexOf('name="summary"'), path).toBeGreaterThan(edit.html.indexOf(preview))
      expect(await scriptsOf(edit.html), path).toContain(RENDERER)
    }
  })

  it('previews a refused draft, with the body just as the saved page shows it', async () => {
    const path = `/puzzle/3x3x3/set/OLL/${sune.caseId}`
    const body = '## Notes\n\nA **bold** [video](https://youtu.be/x)'
    const refused = await post(path, { intent: 'save', base_revision_id: '0', name: 'Fishy', aliases: 'Sunny', body, summary: 'x'.repeat(201) })
    expect(refused.status).toBe(400)
    const preview = previewOf(refused.html)
    expect(preview).toContain('Fishy')
    expect(preview).toContain('Sunny')
    await saveCase(sune.caseId, 'Fishy', ['Sunny'], body)
    const saved = prose((await get(path)).html)
    expect(saved).toContain('<strong>bold</strong>')
    expect(prose(preview)).toBe(saved)
  })

  it('keeps the id line under a case named its own id, and a set\'s always', async () => {
    await saveLegacyName(sune.caseId, sune.caseId)
    await saveSet('OLL')
    const idLine = (html: string): string | undefined => /<p class="id-line"[^>]*>.*?<\/p>/.exec(html)?.[0]
    const view = idLine((await get(`/puzzle/3x3x3/set/OLL/${sune.caseId}`)).html)
    expect(view).toContain('<code')
    expect(view).not.toContain('hidden')
    const preview = idLine(previewOf((await get(`/puzzle/3x3x3/set/OLL/${sune.caseId}?action=edit`)).html))
    expect(preview).toContain(sune.caseId)
    expect(preview).not.toContain('hidden')
    expect(preview).not.toContain('data-same-as')
    // A set's page always says its id, which is a random one that is nobody's name.
    expect(idLine((await get('/puzzle/3x3x3/set/OLL')).html)).toContain(`<code data-astro-cid-s7fn5vct>${SET_ID.OLL}</code>`)
    expect(idLine(previewOf((await get('/puzzle/3x3x3/set/OLL?action=edit')).html))).toContain('data-always')
  })

  it('previews a case\'s breadcrumbs as no second landmark or current page', async () => {
    const { html } = await get(`/puzzle/3x3x3/set/OLL/${sune.caseId}?action=edit`)
    expect(html.match(/<nav class="crumbs"/g)).toHaveLength(1)
    const preview = previewOf(html)
    expect(preview).toContain('data-preview="crumb"')
    expect(preview).not.toContain('aria-current')
    expect(preview).not.toContain('aria-label="Breadcrumbs"')
  })

  it('gives the preview of a method refused for having no name a heading with text', async () => {
    const form = { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'Roux', body: '', summary: '' }
    expect((await post('/?action=create', form)).status).toBe(303)
    const [revision] = await db.sql<Array<{ id: number }>>`select max(id) as id from revisions`
    const refused = await post('/puzzle/3x3x3/method/Roux?action=edit', { ...form, intent: 'save', base_revision_id: String(revision?.id), puzzle: SET_PUZZLE_ID, name: '' })
    expect(refused.status).toBe(400)
    const heading = /<h2 class="page-title"[^>]*>(.*?)<\/h2>/s.exec(previewOf(refused.html))?.[1] ?? ''
    expect(heading.replace(/<span[^>]*\shidden[^>]*>.*?<\/span>/g, '').replace(/<[^>]*>/g, '')).toBe('Unnamed method')
  })

  it('previews a paginated set\'s page links as no landmark or current page', async () => {
    const view = (await get('/puzzle/3x3x3/set/ZBLS')).html
    expect(view.match(/<nav class="pages"/g)).toHaveLength(2)
    const preview = previewOf((await get('/puzzle/3x3x3/set/ZBLS?action=edit')).html)
    expect(preview.match(/class="pages"/g)).toHaveLength(2)
    expect(preview.match(/<a [^>]*data-current[^>]*>1<\/a>/g)).toHaveLength(2)
    expect(preview).not.toContain('<nav')
    expect(preview).not.toContain('aria-current')
  })
  // ---- Page ids (#37) ----

  /** The page id of the alg, as the database holds it. */
  const algPageId = async (): Promise<string> => (await db.sql<Array<{ page_id: string }>>`select page_id from algs where canonical = ${sune.canonical}`)[0]?.page_id ?? ''
  const methodPageId = async (name: string): Promise<string> => (await db.sql<Array<{ page_id: string }>>`
    select m.page_id from methods m join revisions r on r.method_id = m.id where r.name = ${name} limit 1`)[0]?.page_id ?? ''

  it('loads any page in place by its id: /page/<id> and the id path of each kind, with the canonical link to its name', async () => {
    await createAlgFor(SUNE)
    await saveSet('Orient')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'])
    expect((await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.OLL, body: '', summary: '' })).status).toBe(303)
    const alg = await algPageId()
    const method = await methodPageId('CFOP')
    expect(alg).toMatch(/^[a-z0-9]{8}$/)
    expect(method).toMatch(/^[a-z0-9]{8}$/)
    const pages: Array<{ what: string, id: string, paths: string[], canonical: string, text: string }> = [
      { what: 'alg', id: alg, paths: [`/page/${alg}`, `/alg/${alg}`], canonical: algPagePath(), text: 'R U R′ U R U2 R′' },
      { what: 'set', id: SET_ID.OLL, paths: [`/page/${SET_ID.OLL}`, `/puzzle/3x3x3/set/${SET_ID.OLL}`], canonical: '/puzzle/3x3x3/set/Orient', text: '<h1' },
      { what: 'case', id: sune.caseId, paths: [`/page/${sune.caseId}`, `/puzzle/3x3x3/set/${SET_ID.OLL}/${sune.caseId}`, `/puzzle/3x3x3/set/OLL/${sune.caseId}`], canonical: '/puzzle/3x3x3/set/Orient/OLL_27', text: 'OLL 27' },
      { what: 'method', id: method, paths: [`/page/${method}`, `/puzzle/3x3x3/method/${method}`], canonical: '/puzzle/3x3x3/method/CFOP', text: 'CFOP' }
    ]
    for (const page of pages) {
      for (const path of page.paths) {
        const r = await get(path)
        expect(r.status, path).toBe(200) // in place: no redirect
        expect(canonical(r.html), path).toBe(page.canonical)
        expect(r.html, path).toContain(page.text)
        expect(r.html, path).toContain(page.id) // the page says its id
      }
    }
    // Views and queries carry over.
    expect((await get(`/page/${SET_ID.OLL}?action=history`)).html).toContain('class="history"')
    expect((await get(`/page/${alg}?action=history`)).status).toBe(200)
  })

  it('answers 404 for an id that no page has, or that is not one, and only reads at /page', async () => {
    for (const path of ['/page/aaaaaaaa', '/page/ABCD1234', '/page/abc', '/page/R_U_R%27', '/alg/aaaaaaaa', '/puzzle/3x3x3/method/aaaaaaaa']) {
      expect((await get(path)).status, path).toBe(404)
    }
    expect((await post(`/page/${SET_ID.OLL}`, { intent: 'save' })).status).toBe(405)
    // A case id the engine lists is a page even before it has a record, and so is a set before its first edit.
    expect((await get(`/page/${other}`)).status).toBe(200)
    expect((await get(`/page/${SET_ID.PLL}`)).status).toBe(200)
  })

  it('keeps the name URL canonical, and an id URL canonical only for a page with no name', async () => {
    // A case with no name has its id as its address; naming it makes the name's the canonical.
    expect(canonical((await get(`/page/${other}`)).html)).toBe(`/puzzle/3x3x3/set/OLL/${other}`)
    await saveCase(other, 'OLL 7')
    expect(canonical((await get(`/page/${other}`)).html)).toBe('/puzzle/3x3x3/set/OLL/OLL_7')
    // A set is at its name, whatever it is reached by, and its built-in name stays an address after a rename.
    expect(canonical((await get(`/puzzle/3x3x3/set/${SET_ID.OLL}`)).html)).toBe('/puzzle/3x3x3/set/OLL')
    await saveSet('Orient')
    for (const path of [`/puzzle/3x3x3/set/${SET_ID.OLL}`, '/puzzle/3x3x3/set/OLL', '/puzzle/3x3x3/set/Orient']) expect(canonical((await get(path)).html), path).toBe('/puzzle/3x3x3/set/Orient')
    expect(await get('/puzzle/3x3x3/set/orient')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/Orient' }) // another spelling of its name
    expect((await get('/puzzle/3x3x3/set/oll')).status).toBe(200) // the name it was built with, in any case, is an alias
    expect(canonical((await get(`/puzzle/3x3x3/set/${SET_ID.OLL}/${other}`)).html)).toBe('/puzzle/3x3x3/set/Orient/OLL_7')
  })

  it('refuses a name or alias that is the id of any page, on saves and restores alike', async () => {
    await createAlgFor(SUNE)
    const alg = await algPageId()
    const taken = [alg, SET_ID.PLL, third, other.toUpperCase()]
    // A set and a case, by form.
    for (const id of taken) {
      const set = await edit('/puzzle/3x3x3/set/OLL', SET_ID.OLL, 'Fine', [id], '')
      expect(set.status, id).toBe(400)
      expect(set.html, id).toMatch(/is the id of/)
      const named = await edit(`/puzzle/3x3x3/set/OLL/${sune.caseId}`, sune.caseId, id, [], '')
      expect(named.status, id).toBe(400)
      expect(named.html, id).toMatch(/is the id of/)
    }
    // A method, by form.
    for (const id of taken) {
      const r = await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'Roux', aliases: id, body: '', summary: '' })
      expect(r.status, id).toBe(400)
      expect(r.html, id).toMatch(/is the id of/)
    }
    expect(await revisions(SET_ID.OLL)).toEqual([])
    expect(await revisions(sune.caseId)).toEqual([])
    // A restore of a revision that was written before the id existed: set one by hand.
    await saveSet('Orient')
    const [first = 0] = await revisions(SET_ID.OLL)
    await db.sql`update revisions set name = ${alg} where id = ${first}`
    await saveSet('Orient again')
    const restored = await restore('/puzzle/3x3x3/set/OLL?action=history', SET_ID.OLL, first)
    expect(restored.status).toBe(400)
    expect(restored.html).toMatch(/is the id of/)
  })

  it('shows each page its id, and links the page ids of protected pages as the protected-pages file lists them', async () => {
    await createAlgFor(SUNE)
    expect((await get(algPagePath())).html).toMatch(new RegExp(`<p class="id-line"[^>]*>Alg id <code[^>]*>${await algPageId()}</code></p>`))
    expect((await get('/puzzle/3x3x3/set/OLL')).html).toContain(SET_ID.OLL)
  })

  it('posts the edit and restore forms of a page loaded at /page/<id> to its own id URL, and they work', async () => {
    await createAlgFor(SUNE)
    const alg = await algPageId()
    // Alg: edit, then restore.
    const edit1 = await get(`/page/${alg}?action=edit`)
    expect(edit1.status).toBe(200)
    expect(edit1.html).toContain(`action="/alg/${alg}?action=edit"`)
    const base = (await db.sql<Array<{ id: number }>>`select max(id) as id from revisions where alg_id = (select id from algs where page_id = ${alg})`)[0]?.id ?? 0
    const saved = await post(`/alg/${alg}?action=edit`, { intent: 'save', base_revision_id: String(base), body: 'First words.', summary: '' })
    expect(saved.status, saved.html).toBe(303)
    const again = await post(`/alg/${alg}?action=edit`, { intent: 'save', base_revision_id: String((await db.sql<Array<{ id: number }>>`select max(id) as id from revisions where alg_id = (select id from algs where page_id = ${alg})`)[0]?.id ?? 0), body: 'Second words.', summary: '' })
    expect(again.status).toBe(303)
    const history = await get(`/page/${alg}?action=history`)
    expect(history.html).toContain(`action="/alg/${alg}?action=history"`)
    // Method: both forms.
    expect((await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.OLL, body: '', summary: '' })).status).toBe(303)
    const id = await methodPageId('CFOP')
    const form = await get(`/page/${id}?action=edit`)
    expect(form.html).toContain(`action="/puzzle/${SET_PUZZLE_ID}/method/${id}?action=edit"`)
    const rev = async (): Promise<string> => String((await db.sql<Array<{ id: number }>>`select max(id) as id from revisions where method_id = (select id from methods where page_id = ${id})`)[0]?.id ?? 0)
    expect((await post(`/puzzle/3x3x3/method/${id}?action=edit`, { intent: 'save', base_revision_id: await rev(), puzzle: SET_PUZZLE_ID, name: 'CFOP', aliases: '', set: SET_ID.OLL, body: 'x', summary: '' })).status).toBe(303)
    expect((await get(`/page/${id}?action=history`)).html).toContain(`action="/puzzle/${SET_PUZZLE_ID}/method/${id}?action=history"`)
  })

  it('keeps a method\'s forms on the method however it is renamed, and reads a percent-encoded id', async () => {
    expect((await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.OLL, body: '', summary: '' })).status).toBe(303)
    const id = await methodPageId('CFOP')
    const stale = await get('/puzzle/3x3x3/method/CFOP?action=edit')
    expect(stale.html).toContain(`action="/puzzle/${SET_PUZZLE_ID}/method/${id}?action=edit"`)
    // Renamed, and another method takes the old name: the stale form still reaches the first.
    const rev = async (): Promise<string> => String((await db.sql<Array<{ id: number }>>`select max(id) as id from revisions where method_id = (select id from methods where page_id = ${id})`)[0]?.id ?? 0)
    expect((await post(`/puzzle/3x3x3/method/${id}?action=edit`, { intent: 'save', base_revision_id: await rev(), puzzle: SET_PUZZLE_ID, name: 'Fridrich', aliases: '', set: SET_ID.OLL, body: '', summary: '' })).status).toBe(303)
    expect((await post('/?action=create', { intent: 'create', base_revision_id: '0', puzzle: SET_PUZZLE_ID, name: 'CFOP', set: SET_ID.PLL, body: '', summary: '' })).status).toBe(303)
    expect((await post(`/puzzle/3x3x3/method/${id}?action=edit`, { intent: 'save', base_revision_id: await rev(), puzzle: SET_PUZZLE_ID, name: 'Fridrich', aliases: '', set: SET_ID.OLL, body: 'more', summary: '' })).status).toBe(303)
    expect((await db.sql<Array<{ body: string }>>`select body from revisions where method_id = (select id from methods where page_id = ${id}) order by id desc limit 1`)[0]?.body).toBe('more')
    // The id with a character percent-encoded is still the id.
    const encoded = `%${id.charCodeAt(0).toString(16).padStart(2, '0')}${id.slice(1)}`
    const r = await get(`/puzzle/3x3x3/method/${encoded}`)
    expect(r.status).toBe(200)
    expect(canonical(r.html)).toBe('/puzzle/3x3x3/method/Fridrich')
  })

  it('labels a set\'s checkbox on a method form by its name, with the name it was built with beside a new one, and never its id', async () => {
    const boxes = (html: string): string[] => [...html.matchAll(/<label[^>]*><input type="checkbox" name="set"[^>]*>(.*?)<\/label>/g)].map((m) => (m[1] ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim())
    const plain = boxes((await get('/?action=create')).html)
    expect(plain).toContain('OLL')
    expect(plain.some((t) => (Object.values(SET_ID) as string[]).some((id) => t.includes(id)))).toBe(false)
    await saveSet('Orient')
    const renamed = boxes((await get('/?action=create')).html)
    expect(renamed).toContain('Orient OLL')
    expect(renamed.some((t) => t.includes(SET_ID.OLL))).toBe(false)
  })

  it('answers a create for an alg that already exists, reached by its id, with a redirect to it', async () => {
    await createAlgFor(SUNE)
    const alg = await algPageId()
    const before = (await db.sql<Array<{ n: number }>>`select count(*)::int as n from algs`)[0]?.n
    for (const path of [`/alg/${alg}`, algPagePath()]) {
      const r = await post(path, { intent: 'create' })
      expect(r.status, path).toBe(303)
      expect(r.location, path).toBe(algPagePath())
    }
    expect((await db.sql<Array<{ n: number }>>`select count(*)::int as n from algs`)[0]?.n).toBe(before)
  })

  describe('puzzles', () => {
    const createPuzzle = async (name: string, aliases: string[] = []): Promise<void> => {
      const r = await post('/puzzle?action=create', { intent: 'create', base_revision_id: '0', name, aliases: aliases.join('\n'), body: '', summary: '' })
      expect(r.status, r.html).toBe(303)
    }
    const createMethod = async (puzzleId: string, name: string, aliases: string[] = [], sets: string[] = []): ReturnType<typeof post> => {
      const form = new URLSearchParams({ intent: 'create', base_revision_id: '0', puzzle: puzzleId, name, aliases: aliases.join('\n'), body: '', summary: '' })
      for (const set of sets) form.append('set', set)
      const r = await fetch(origin + '/?action=create', { method: 'POST', redirect: 'manual', headers: { origin }, body: form })
      return { status: r.status, location: r.headers.get('location'), html: await r.text() }
    }
    const puzzlePageId = async (name: string): Promise<string> => (await db.sql<Array<{ page_id: string }>>`
      select p.page_id from puzzles p join revisions r on r.puzzle_id = p.id where r.name = ${name} limit 1`)[0]?.page_id ?? ''

    it('lists the 3×3×3 that the migration made, with its sets, and lets anyone create more', async () => {
      const list = await get('/puzzle')
      expect(list.status).toBe(200)
      expect(hrefs(list.html)).toContain('/puzzle/3x3x3')
      await createPuzzle('4x4x4', ['Revenge', '4x4'])
      const after = await get('/puzzle')
      expect(hrefs(after.html)).toEqual(expect.arrayContaining(['/puzzle/3x3x3', '/puzzle/4x4x4']))
      expect(after.html).toContain('4×4×4')
      expect(after.html).toContain('4×4')
      const page = await get('/puzzle/4x4x4')
      expect(page.status).toBe(200)
      expect(canonical(page.html)).toBe('/puzzle/4x4x4')
      expect(page.html).toContain('Puzzle id')
    })

    it('shows a puzzle\'s methods and sets, each linking to its page', async () => {
      await createPuzzle('4×4×4')
      expect((await createMethod(SET_PUZZLE_ID, 'CFOP', [], [SET_ID.OLL])).status).toBe(303)
      expect((await createMethod(await puzzlePageId('4×4×4'), 'Yau')).status).toBe(303)
      const three = await get('/puzzle/3x3x3')
      expect(hrefs(three.html)).toEqual(expect.arrayContaining(['/puzzle/3x3x3/method/CFOP', '/puzzle/3x3x3/set/OLL', '/puzzle/3x3x3/set/PLL']))
      expect(hrefs(three.html)).not.toContain('/puzzle/3x3x3/method/Yau')
      const four = await get('/puzzle/4x4x4')
      expect(hrefs(four.html)).toContain('/puzzle/4x4x4/method/Yau')
      expect(hrefs(four.html).filter((h) => h.includes('/set/'))).toEqual([]) // no sets yet
    })

    it('spells × as x in its path, and sends any other spelling to it', async () => {
      expect((await get('/puzzle/3x3x3')).status).toBe(200)
      expect(await get('/puzzle/3%C3%973%C3%973')).toMatchObject({ status: 301, location: '/puzzle/3x3x3' })
      expect(await get('/puzzle/3X3X3?action=history')).toMatchObject({ status: 301, location: '/puzzle/3x3x3?action=history' })
      expect(await get('/puzzle/3%C3%973%C3%973/set/PLL')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/set/PLL' })
      expect(await get('/puzzle/3%C3%973%C3%973/method/CFOP?action=edit')).toMatchObject({ status: 301, location: '/puzzle/3x3x3/method/CFOP?action=edit' })
      expect((await get('/puzzle/Nope')).status).toBe(404)
    })

    it('accepts an alias or the id in place, and sends a former name to the puzzle\'s page', async () => {
      await createPuzzle('4x4x4', ['Revenge'])
      const id = await puzzlePageId('4×4×4')
      for (const path of ['/puzzle/Revenge', '/puzzle/revenge', `/puzzle/${id}`, `/page/${id}`]) {
        const r = await get(path)
        expect(r.status, path).toBe(200)
        expect(canonical(r.html), path).toBe('/puzzle/4x4x4')
      }
      // Renamed, the old name and its alias go to the new one.
      const [base = 0] = (await db.sql<Array<{ id: number }>>`select max(r.id) as id from revisions r join puzzles p on p.id = r.puzzle_id where p.page_id = ${id}`).map((r) => r.id)
      const saved = await post(`/puzzle/${id}?action=edit`, { intent: 'save', base_revision_id: String(base), name: 'Master cube', aliases: 'Revenge', body: '', summary: '' })
      expect(saved).toMatchObject({ status: 303, location: '/puzzle/Master_cube' })
      expect(await get('/puzzle/4x4x4')).toMatchObject({ status: 302, location: '/puzzle/Master_cube' })
      expect((await get('/puzzle/Revenge')).status).toBe(200)
    })

    it('keeps puzzle names and aliases unique, and refuses a name that is a page id', async () => {
      await createPuzzle('4×4×4', ['Revenge'])
      const clash = await post('/puzzle?action=create', { intent: 'create', base_revision_id: '0', name: 'Cube five', aliases: 'revenge', body: '', summary: '' })
      expect(clash.status).toBe(400)
      expect(clash.html).toContain('Another puzzle already goes by')
      const same = await post('/puzzle?action=create', { intent: 'create', base_revision_id: '0', name: '4x4x4', aliases: '', body: '', summary: '' })
      expect(same.status).toBe(400)
      const id = await post('/puzzle?action=create', { intent: 'create', base_revision_id: '0', name: SET_PUZZLE_ID.toUpperCase(), aliases: '', body: '', summary: '' })
      expect(id.status).toBe(400)
      expect(id.html).toContain('the id of a page')
    })

    it('gives puzzles revisions, history, diffs and recent changes, and the protected-page rule', async () => {
      const id = SET_PUZZLE_ID
      const [first = 0] = (await db.sql<Array<{ id: number }>>`select r.id from revisions r join puzzles p on p.id = r.puzzle_id where p.page_id = ${id}`).map((r) => r.id)
      const saved = await post(`/puzzle/${id}?action=edit`, { intent: 'save', base_revision_id: String(first), name: '3×3×3', aliases: '3x3\nCube', body: 'The cube.', summary: 'Describe it' })
      expect(saved).toMatchObject({ status: 303, location: '/puzzle/3x3x3' })
      const [, second = 0] = (await db.sql<Array<{ id: number }>>`select r.id from revisions r join puzzles p on p.id = r.puzzle_id where p.page_id = ${id} order by r.id`).map((r) => r.id)
      expect(hrefs((await get('/puzzle/3x3x3?action=history')).html)).toEqual(expect.arrayContaining([`/diff/${second}`, `/diff/${first}`]))
      const diff = await get(`/diff/${second}`)
      expect(diff.status).toBe(200)
      expect(diff.html).toContain('The cube.')
      expect(hrefs(diff.html)).toContain('/puzzle/3x3x3?action=history')
      expect((await get(`/revision/${first}`)).status).toBe(200)
      const recent = await get('/recent-changes')
      expect(hrefs(recent.html)).toEqual(expect.arrayContaining([`/diff/${second}`, '/puzzle/3x3x3']))
      expect((await get('/puzzle/3x3')).status).toBe(200) // the alias
      const restored = await post(`/puzzle/${id}?action=history`, { intent: 'restore', revision_id: String(first), base_revision_id: String(second) })
      expect(restored.status).toBe(303)
    })

    it('puts a method below its puzzle, with names that only need to be unique within it', async () => {
      await createPuzzle('4×4×4')
      await createPuzzle('5×5×5')
      const four = await puzzlePageId('4×4×4')
      const five = await puzzlePageId('5×5×5')
      expect((await createMethod(four, 'Yau', ['Yau method'])).location).toBe('/puzzle/4x4x4/method/Yau')
      expect((await createMethod(five, 'Yau', ['Yau method'])).location).toBe('/puzzle/5x5x5/method/Yau')
      const dup = await createMethod(five, 'yau')
      expect(dup.status).toBe(400)
      expect(dup.html).toContain('Another method on this puzzle')
      const aliasDup = await createMethod(four, 'Other', ['YAU'])
      expect(aliasDup.status).toBe(400)
      for (const [path, name] of [['/puzzle/4x4x4/method/Yau', 'Yau'], ['/puzzle/5x5x5/method/Yau_method', 'Yau']] as const) {
        const r = await get(path)
        expect(r.status, path).toBe(200)
        expect(r.html).toContain(name)
      }
      expect(await get('/puzzle/4x4x4/method/yau')).toMatchObject({ status: 301, location: '/puzzle/4x4x4/method/Yau' })
      // The old path is gone, with no redirect.
      for (const path of ['/method/Yau', '/set/OLL/', '/puzzle/3x3x3/method/Yau', '/puzzle/4x4x4/set/PLL']) expect((await get(path)).status, path).toBe(404)
      // Search lists the two as it does two cases of one name.
      const search = await get('/search?q=Yau')
      expect(search.status).toBe(200)
      expect(hrefs(search.html)).toEqual(expect.arrayContaining(['/puzzle/4x4x4/method/Yau', '/puzzle/5x5x5/method/Yau']))
    })

    it('offers a method only its puzzle\'s sets, and clears them when the method moves', async () => {
      await createPuzzle('4×4×4')
      const four = await puzzlePageId('4×4×4')
      expect((await createMethod(SET_PUZZLE_ID, 'CFOP', [], [SET_ID.F2L, SET_ID.OLL])).status).toBe(303)
      const methodId = await methodPageId('CFOP')
      const form = (await get('/puzzle/3x3x3/method/CFOP?action=edit')).html
      expect(form).toMatch(new RegExp(`<option value="${SET_PUZZLE_ID}" selected[^>]*>3×3×3</option>`))
      expect(form).toMatch(new RegExp(`name="set" value="${SET_ID.OLL}" checked`))
      // A set can't go on a puzzle that has none.
      const noSets = await createMethod(four, 'Yau', [], [SET_ID.OLL])
      expect(noSets.status).toBe(303)
      expect((await db.sql<Array<{ set_ids: string[] }>>`select set_ids from revisions r join methods m on m.id = r.method_id where m.page_id = ${methodId}`)[0]?.set_ids).toEqual([SET_ID.F2L, SET_ID.OLL])
      expect((await db.sql<Array<{ set_ids: string[] }>>`select set_ids from revisions where method_id is not null and name = 'Yau'`)[0]?.set_ids).toEqual([])
      expect((await get('/puzzle/4x4x4/method/Yau?action=edit')).html).not.toContain('name="set"')
      // Moving it clears its sets, and its old path leads to the new one.
      const [base = 0] = (await db.sql<Array<{ id: number }>>`select max(r.id) as id from revisions r join methods m on m.id = r.method_id where m.page_id = ${methodId}`).map((r) => r.id)
      const moved = await post(`/puzzle/3x3x3/method/${methodId}?action=edit`, { intent: 'save', base_revision_id: String(base), puzzle: four, name: 'CFOP', aliases: '', set: SET_ID.OLL, body: '', summary: '' })
      expect(moved).toMatchObject({ status: 303, location: '/puzzle/4x4x4/method/CFOP' })
      expect((await db.sql<Array<{ set_ids: string[], puzzle_id: number }>>`select set_ids, method_puzzle_id as puzzle_id from revisions r join methods m on m.id = r.method_id where m.page_id = ${methodId} order by r.id desc limit 1`)[0]?.set_ids).toEqual([])
      expect(await get('/puzzle/3x3x3/method/CFOP')).toMatchObject({ status: 302, location: '/puzzle/4x4x4/method/CFOP' })
      expect((await get('/puzzle/4x4x4/method/CFOP')).status).toBe(200)
      expect(hrefs((await get('/puzzle/3x3x3/set/OLL')).html)).not.toContain('/puzzle/4x4x4/method/CFOP')
      // The move is in its history and diff, and the set's page no longer lists it.
      const [latest = 0] = (await db.sql<Array<{ id: number }>>`select max(r.id) as id from revisions r join methods m on m.id = r.method_id where m.page_id = ${methodId}`).map((r) => r.id)
      const diff = await get(`/diff/${latest}`)
      expect(diff.html).toMatch(/<h2[^>]*>Puzzle<\/h2>/) // the puzzle is a field of the revision, so its move is a change
      expect(hrefs(diff.html)).toContain('/puzzle/4x4x4/method/CFOP?action=history')
      expect((await get(`/page/${methodId}`)).status).toBe(200)
      expect(canonical((await get(`/page/${methodId}`)).html)).toBe('/puzzle/4x4x4/method/CFOP')
    })

    it('reads an 8-character segment as a name when no puzzle has it as an id', async () => {
      await createPuzzle('10x10x10')
      await createPuzzle('Pyraminx')
      await createPuzzle('abcd1234')
      expect((await get('/puzzle/10x10x10')).status).toBe(200)
      expect(await get('/puzzle/pyraminx')).toMatchObject({ status: 301, location: '/puzzle/Pyraminx' })
      expect((await get('/puzzle/Pyraminx')).status).toBe(200)
      expect((await get('/puzzle/abcd1234')).status).toBe(200)
      expect((await get('/puzzle/zzzzzzzz')).status).toBe(404)
    })

    it('reads an X between digits as × too, in the form and in search', async () => {
      await createPuzzle('4X4X4', ['5X5'])
      expect(hrefs((await get('/puzzle')).html)).toContain('/puzzle/4x4x4')
      expect((await get('/puzzle/4x4x4')).html).toContain('4×4×4')
      expect(await get('/puzzle/4X4X4')).toMatchObject({ status: 301, location: '/puzzle/4x4x4' })
      for (const q of ['4x4x4', '4X4X4', '4×4×4']) {
        expect(await get(`/search?q=${encodeURIComponent(q)}`), q).toMatchObject({ status: 302, location: '/puzzle/4x4x4' })
      }
      expect(await get('/search?q=5X5')).toMatchObject({ status: 302, location: '/puzzle/4x4x4' })
    })

    it('posts every form to the puzzle\'s id, which no rename of its name can change', async () => {
      const action = (html: string, form: string): string | undefined => new RegExp(`<form method="post" action="([^"]*)"[^>]*id="${form}"`).exec(html)?.[1]
      expect(action((await get('/puzzle/3x3x3/set/OLL?action=edit')).html, 'editor')).toBe(`/puzzle/${SET_PUZZLE_ID}/set/${SET_ID.OLL}?action=edit`)
      expect((await get('/puzzle/3x3x3/set/OLL?action=history')).status).toBe(200)
      expect((await createMethod(SET_PUZZLE_ID, 'CFOP')).status).toBe(303)
      const method = await methodPageId('CFOP')
      expect(action((await get('/puzzle/3x3x3/method/CFOP?action=edit')).html, 'editor')).toBe(`/puzzle/${SET_PUZZLE_ID}/method/${method}?action=edit`)
      await createAlgFor(SUNE)
      await saveSet('Orient')
      await saveCase(sune.caseId, 'OLL 27')
      expect(action((await get(`/puzzle/3x3x3/set/OLL/${sune.caseId}?action=edit`)).html, 'editor')).toBe(`/puzzle/${SET_PUZZLE_ID}/set/${SET_ID.OLL}/${sune.caseId}`)
      // A renamed puzzle and a new one with its old name don't take the edit.
      const [first = 0] = (await db.sql<Array<{ id: number }>>`select r.id from revisions r join puzzles p on p.id = r.puzzle_id where p.page_id = ${SET_PUZZLE_ID}`).map((r) => r.id)
      expect((await post(`/puzzle/${SET_PUZZLE_ID}?action=edit`, { intent: 'save', base_revision_id: String(first), name: 'Cube', aliases: '', body: '', summary: '' })).status).toBe(303)
      await createPuzzle('3×3×3')
      const rev = (await revisions(SET_ID.OLL)).at(-1) ?? 0
      expect((await post(`/puzzle/${SET_PUZZLE_ID}/set/${SET_ID.OLL}?action=edit`, { intent: 'save', base_revision_id: String(rev), name: 'Orient again', aliases: '', body: '', summary: '' })).status).toBe(303)
    })

    it('lists every method and every set at / and /set, with links to the new paths', async () => {
      expect((await createMethod(SET_PUZZLE_ID, 'CFOP', [], [SET_ID.OLL])).status).toBe(303)
      expect(hrefs((await get('/')).html)).toEqual(expect.arrayContaining(['/puzzle/3x3x3/method/CFOP', '/puzzle/3x3x3/set/OLL']))
      const sets = hrefs((await get('/set')).html)
      expect(sets).toEqual(expect.arrayContaining(['/puzzle/3x3x3/set/OLL', '/puzzle/3x3x3/set/PLL']))
      expect(sets.filter((h) => /^\/set\//.test(h))).toEqual([])
    })

    it('renames the 3×3×3 and the links to its sets follow', async () => {
      const [first = 0] = (await db.sql<Array<{ id: number }>>`select r.id from revisions r join puzzles p on p.id = r.puzzle_id where p.page_id = ${SET_PUZZLE_ID}`).map((r) => r.id)
      expect((await post(`/puzzle/${SET_PUZZLE_ID}?action=edit`, { intent: 'save', base_revision_id: String(first), name: 'Cube', aliases: '3x3x3', body: '', summary: '' })).status).toBe(303)
      expect(hrefs((await get('/set')).html)).toContain('/puzzle/Cube/set/OLL')
      expect(await get('/puzzle/3x3x3/set/OLL')).toMatchObject({ status: 200 }) // the alias serves in place
      expect(await get('/puzzle/Cube/set/OLL')).toMatchObject({ status: 200 })
    })
  })
})
