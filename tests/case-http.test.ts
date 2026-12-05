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
import { casePath } from '../src/lib/alg-url'
import { routable } from '../src/lib/case-urls'
import { createAlg } from '../src/lib/server/algs'
import { setCaseUrlNames } from '../src/lib/server/case-pages'
import { startSubmit } from '../src/lib/ui/submit-client'
import { writeErrors } from '../src/copy'
import { createTestDb, type TestDb } from './test-db'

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
    const caseId = result.analysis.sets.find((s) => s.id === 'OLL')?.caseId ?? ''
    sune = { caseId, canonical: result.analysis.canonical }
    const { enumerateCases } = await import('../src/lib/analyzer/cases')
    ;[other = '', third = ''] = (enumerateCases('OLL')?.cases ?? []).map((c) => c.id).filter((id) => id !== caseId)
  }, 180_000)

  beforeEach(async () => {
    await db.sql`truncate revisions, case_pages, set_pages, algs restart identity cascade`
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
    expect((await edit('/set/OLL', 'OLL', name, aliases, '')).status).toBe(303)
  }
  const saveCase = async (caseId: string, name: string, aliases: string[] = [], body = ''): Promise<string | null> => {
    const r = await edit(`/set/OLL/${caseId}`, caseId, name, aliases, body)
    expect(r.status, r.html).toBe(303)
    return r.location
  }
  const restore = async (path: string, key: string, revision: number): ReturnType<typeof post> =>
    await post(path, { intent: 'restore', revision_id: String(revision), base_revision_id: String((await revisions(key)).at(-1) ?? 0) })
  const canonical = (html: string): string | undefined => /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1]
  const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '')
  /** The links on a page to one case, whichever of its URLs they use, without queries. */
  const caseLinks = (html: string, ...forms: string[]): string[] =>
    [...new Set(hrefs(html).map((h) => h.split('?')[0] ?? '').filter((h) => forms.some((f) => h === `/set/OLL/${f}`)))]

  /** Every URL segment that opens the Sune case as these tests name it. */
  const everyForm = (): string[] => ['27', 'OLL_27', 'Sune', 'sune', 'oll_27', sune.caseId]

  it('lands a save on the canonical URL, which every form of the URL names', async () => {
    await saveSet('OLL', ['Orientation'])
    expect(await saveCase(sune.caseId, 'OLL 27', ['Sune', 'Orientation fishy'])).toBe('/set/OLL/27')
    for (const form of ['27', 'OLL_27', sune.caseId, 'Sune', 'Orientation_fishy', 'fishy']) {
      for (const set of ['OLL', 'Orientation']) {
        const r = await get(`/set/${set}/${form}`)
        expect(r.status, form).toBe(200)
        expect(canonical(r.html), form).toBe('/set/OLL/27')
      }
    }
    expect((await get('/set/OLL/oll_27')).location).toBe('/set/OLL/27')
    expect((await get('/set/OLL/nope')).status).toBe(404)
  })

  it('links the canonical URL from set, alg, submit, search, recent changes and history pages', async () => {
    await createAlgFor(SUNE)
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'], 'zamboni')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'], 'zamboni again')
    const forms = everyForm()
    const slug = encodeURIComponent(SUNE)
    const pages = [
      '/set/OLL', algPagePath(), `/submit?alg=${slug}`,
      '/search?q=zamboni', '/recent-changes', '/set/OLL/Sune?action=history', `/set/OLL/${sune.caseId}?diff=${(await revisions(sune.caseId)).at(-1) ?? 0}`
    ]
    for (const path of pages) {
      const r = await get(path)
      expect(r.status, path).toBe(200)
      expect(caseLinks(r.html, ...forms), path).toEqual(['/set/OLL/27'])
    }
    expect(await get('/search?q=OLL+27')).toMatchObject({ status: 302, location: '/set/OLL/27' })
  })

  /** An attribute's value or a URL as the page's HTML spells it, unescaped. */
  const unescapeHtml = (s: string): string => s.replaceAll('&quot;', '"').replaceAll('&#34;', '"').replaceAll('&#39;', "'").replaceAll('&#38;', '&').replaceAll('&amp;', '&')
  const algPagePath = (): string => `/alg/${sune.canonical.replaceAll(' ', '_').replaceAll('′', "'")}`

  it('links the canonical URL from the page of an alg nobody has submitted', async () => {
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'])
    const r = await get(algPagePath())
    expect(r.status).toBe(200)
    expect(caseLinks(r.html, ...everyForm())).toEqual(['/set/OLL/27'])
  })

  it('links the canonical URL in what the submit page shows as an alg is typed', async () => {
    await saveSet('OLL')
    await saveCase(sune.caseId, 'OLL 27', ['Sune'])
    const served = (await get('/submit')).html
    const data = (name: string): string => unescapeHtml(new RegExp(`data-${name}="([^"]*)"`).exec(served)?.[1] ?? '')
    let typed: () => void = () => {}
    const input = { value: '', form: null, addEventListener: (_: string, listener: () => void) => { typed = listener } }
    const out = { innerHTML: '', dataset: { setNames: data('set-names'), caseNames: data('case-names'), caseUrls: data('case-urls') } }
    const elements: Record<string, object> = { '#alg': input, '#analysis': out, '#actions': { innerHTML: '', hidden: true } }
    vi.stubGlobal('location', new URL(`${origin}/submit`))
    vi.stubGlobal('history', { replaceState: () => {} })
    try {
      startSubmit({ querySelector: (selector: string) => elements[selector] ?? null } as unknown as Document)
      input.value = SUNE
      typed()
      await vi.waitFor(() => { expect(out.innerHTML).toContain('class="sets"') }, { timeout: 10_000 })
      expect(caseLinks(out.innerHTML, ...everyForm())).toEqual(['/set/OLL/27'])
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
    const { html } = await get('/set/OLL')
    const card = /<h3[^>]*><a href="([^"]*)"[^>]*>OLL 27<\/a><\/h3>\s*<a class="diagram" href="([^"]*)"/.exec(html)
    expect(card?.slice(1)).toEqual(['/set/OLL/27', '/set/OLL/27'])
  })

  it('keeps a space between a case group\'s name and its count, at both heading levels', async () => {
    /** The text of a page's headings of one level, tags stripped. */
    const headings = (html: string, level: 2 | 3): string[] =>
      [...html.matchAll(new RegExp(`<h${level}\\b[^>]*>(.*?)</h${level}>`, 'gs'))].map((m) => (m[1] ?? '').replace(/<[^>]*>/g, ''))
    expect(headings((await get('/set/PLL')).html, 2)).toContain('CPLL skip (4)')
    const zbll = (await get('/set/ZBLL')).html
    expect(headings(zbll, 2)).toContain('OCLL skip (21)')
    expect(headings(zbll, 3)).toContain('COLL skip (4)')
  })

  // Names whose URLs Astro treats specially, each tried as a full name and after the set's name.
  const AWKWARD = [
    '.html', '.html.html', '.html.html.html', '.html.html.html.html', 'x.html', 'index.html', 'index.html.html', '.index.html', '.HTML', '.htm', '..html',
    '%2Ehtml', '%2ehtml', '%252Ehtml', '.%68tml', '%2Ehtml.html', '%2e', '%2E%2E', '%2F', 'a%2Fb', 'a\\b', '\\', '%5C', '%', '100%', '%zz', '%FF', '%C3%A9',
    '%20', '?', '#', '%23', '&', '+', ';', 'é', '404.html', 'favicon.ico', `%${'25'.repeat(8)}41`, `%${'25'.repeat(15)}41`
  ]

  it('routes exactly the names it calls routable, and every canonical URL back to its case', async () => {
    const [page] = await db.sql<Array<{ id: number }>>`insert into set_pages (set_id) values ('OLL') returning id`
    await db.sql`insert into revisions (set_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, 'OLL', '{}', '', '', 'edit')`
    const showsCase = (html: string): boolean => new RegExp(`<code[^>]*>${other}</code>`).test(html)
    const opens = async (path: string): Promise<boolean> => {
      const r = await get(path)
      const named = /<link rel="canonical" href="([^"]*)"/.exec(r.html)?.[1]
      return r.status === 200 && showsCase(r.html) && named !== undefined
    }
    for (const awkward of AWKWARD) {
      for (const name of [awkward, `OLL ${awkward}`]) {
        await db.sql`truncate case_pages cascade`
        await db.sql`delete from revisions where case_page_id is not null`
        // Written straight to the database, so that names the site refuses are tried too.
        const [casePage] = await db.sql<Array<{ id: number }>>`insert into case_pages (set_id, case_id) values ('OLL', ${other}) returning id`
        await db.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) values (${casePage?.id ?? 0}, ${name}, '{}', '', '', 'edit')`
        expect(await opens(casePath('OLL', other, '', name)), `full name ${name}`).toBe(routable(name))
        if (!routable(name)) continue
        const canonicalUrl = casePath('OLL', other, '', (await setCaseUrlNames(db.sql, 'OLL')).get(other))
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
    expect(location).toBe('/set/OLL/OLL_%252Ehtml')
    expect((await get(location ?? '')).status).toBe(200)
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
    expect(await get('/set/OLL/1?action=history')).toMatchObject({ status: 302, location: '/set/OLL/4?action=history' })
    const [first = 0] = await revisions(other)
    expect(await restore(`/set/OLL/${other}?action=history`, other, first)).toMatchObject({ status: 303, location: '/set/OLL/1?action=history' })
  })

  it('refuses to restore a case to a name that would now clash', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(other, 'OLL 4')
    await saveCase(third, '1')
    const before = await revisions(other)
    const r = await restore(`/set/OLL/${other}?action=history`, other, before[0] ?? 0)
    expect(r.status).toBe(400)
    expect(r.html).toContain('<a href="/set/OLL/1">1</a>')
    expect(await revisions(other)).toEqual(before)
  })

  it('refuses to restore a set to names that would now clash', async () => {
    await saveSet('OLL', ['Orient'])
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(third, 'Orient 1')
    const before = await revisions('OLL')
    const r = await restore('/set/OLL?action=history', 'OLL', before[0] ?? 0)
    expect(r.status).toBe(400)
    expect(r.html).toContain('<a href="/set/OLL/1">OLL 1</a>')
    expect(r.html).toContain('<a href="/set/OLL/Orient_1">Orient 1</a>')
    expect(await revisions('OLL')).toEqual(before)
  })

  it('refuses set names that would hide a short form behind another case\'s name or id', async () => {
    await saveCase(other, 'OLL 1', [`New ${third}`])
    await saveCase(third, '1')
    for (const name of ['OLL', 'New']) {
      const r = await edit('/set/OLL', 'OLL', name, [], '')
      expect(r.status, name).toBe(400)
      expect(r.html, name).toContain('role="alert"')
    }
    expect(await revisions('OLL')).toEqual([])
  })

  it('serves a short form to the case a set\'s new name gives it, straight after a swap', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL 1')
    await saveCase(third, 'Orient 1')
    await saveSet('Orient')
    const r = await get('/set/OLL/1')
    expect(r.status).toBe(200)
    expect(canonical(r.html)).toBe('/set/OLL/1')
    expect(r.html).toMatch(/<h1[^>]*>Orient 1<\/h1>/)
  })

  it('refuses set names that would change which case a shared address opens, and says so', async () => {
    await saveCase(other, 'OLL 1')
    await saveCase(third, 'Orient 1')
    // Both cases share /1, which only names saved before short forms could bring about.
    const [page] = await db.sql<Array<{ id: number }>>`insert into set_pages (set_id) values ('OLL') returning id`
    await db.sql`insert into revisions (set_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, 'OLL', '{Orient}', '', '', 'edit')`
    const before = await revisions('OLL')
    const r = await edit('/set/OLL', 'OLL', 'Orient', [], '')
    expect(r.status).toBe(400)
    expect(r.html).toContain(writeErrors.setShortFormMoved('1', 'Orient 1', '/set/OLL/Orient_1', 'OLL 1', '/set/OLL/1'))
    expect(await revisions('OLL')).toEqual(before)
  })

  it('loads an alias that reads like the canonical short form in place', async () => {
    await saveSet('OLL')
    await saveCase(other, 'OLL Big Fish', ['big fish'])
    expect((await get('/set/OLL/big_fish')).status).toBe(200)
    expect((await get('/set/OLL/oll_big_fish')).status).toBe(301)
  })

  it('saves a name whose rest is ".html" at a URL that works', async () => {
    await saveSet('OLL')
    const location = await saveCase(other, 'OLL .html')
    expect(location).toBe('/set/OLL/OLL_.html')
    const r = await get(location ?? '')
    expect(r.status).toBe(200)
    expect(canonical(r.html)).toBe(location)
  })

  it('opens the case with an id however it is capitalized, over a short form left from before', async () => {
    await saveCase(other, `Fresh ${third.toUpperCase()}`)
    const [page] = await db.sql<Array<{ id: number }>>`insert into set_pages (set_id) values ('OLL') returning id`
    await db.sql`insert into revisions (set_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, 'Fresh', '{}', '', '', 'edit')`
    for (const spelling of [third, third.toUpperCase()]) {
      const r = await get(`/set/OLL/${spelling}`)
      expect(r.status, spelling).toBe(200)
      expect(canonical(r.html), spelling).toBe(`/set/OLL/${third}`)
    }
  })
})
