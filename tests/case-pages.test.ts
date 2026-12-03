// Case URLs and the checks on saves, against Postgres. Like the search tests,
// these run only when SEARCH_TEST_DATABASE_URL names a database to build a
// throwaway schema in, which is dropped afterwards.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { enumerateCases } from '../src/lib/analyzer/cases'
import { findCase, latestCaseRevision, findCasePage, saveCaseRevision, setCaseUrlNames, type SaveCaseResult } from '../src/lib/server/case-pages'
import { findSetPage, latestSetRevision, saveSetRevision, type SaveSetResult } from '../src/lib/server/set-pages'
import { createTestDb, type TestDb } from './test-db'

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }
const [A = '', B = '', C = ''] = (enumerateCases('OLL')?.cases ?? []).map((c) => c.id)

describe.skipIf(url === undefined)('case short forms in the database', () => {
  let db: TestDb
  let sql: TestDb['sql']

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'cases')
    sql = db.sql
  }, 120_000)

  beforeEach(async () => {
    await sql`truncate revisions, case_pages, set_pages restart identity cascade`
  })

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  const trySet = async (name: string | null, aliases: string[] = [], body = ''): Promise<SaveSetResult> => {
    const page = await findSetPage(sql, 'OLL')
    const base = page !== undefined ? (await latestSetRevision(sql, page.id))?.id ?? 0 : 0
    return await saveSetRevision(sql, { setId: 'OLL', baseRevisionId: base, record: { name, aliases, body }, summary: '', kind: 'edit', editor: NOBODY })
  }
  const tryCase = async (caseId: string, name: string | null, aliases: string[] = [], body = ''): Promise<SaveCaseResult> => {
    const page = await findCasePage(sql, 'OLL', caseId)
    const base = page !== undefined ? (await latestCaseRevision(sql, page.id))?.id ?? 0 : 0
    return await saveCaseRevision(sql, { setId: 'OLL', caseId, baseRevisionId: base, record: { name, aliases, body }, summary: '', kind: 'edit', editor: NOBODY })
  }
  /** A set record written straight to the database, past the checks: how names saved before short forms can stand. */
  const forceSet = async (name: string, aliases: string[] = []): Promise<void> => {
    const page = await findSetPage(sql, 'OLL') ??
      (await sql<Array<{ id: number }>>`insert into set_pages (set_id) values ('OLL') returning id`)[0]
    await sql`insert into revisions (set_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, ${name}, ${aliases}::text[], '', '', 'edit')`
  }
  const saveSet = async (...args: Parameters<typeof trySet>): Promise<void> => { expect(await trySet(...args)).toMatchObject({ ok: true }) }
  const saveCase = async (...args: Parameters<typeof tryCase>): Promise<void> => { expect(await tryCase(...args)).toMatchObject({ ok: true }) }

  it('has short forms from the set\'s name and aliases, not its id', async () => {
    await saveCase(A, 'OLL 1', ['Orient 2'])
    expect((await setCaseUrlNames(sql, 'OLL')).get(A)).toBe('OLL 1')
    expect(await findCase(sql, 'OLL', '1')).toBeUndefined()
    await saveSet('OLL', ['Orient'])
    expect((await setCaseUrlNames(sql, 'OLL')).get(A)).toBe('1')
    expect(await findCase(sql, 'OLL', '1')).toMatchObject({ kind: 'short', caseId: A })
    expect(await findCase(sql, 'OLL', '2')).toMatchObject({ kind: 'short', caseId: A })
    expect(await findCase(sql, 'OLL', '3')).toBeUndefined()
  })

  it('redirects a short form lost to a case rename or a set rename', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1')
    await saveCase(A, 'OLL 2')
    expect(await findCase(sql, 'OLL', '1')).toEqual({ kind: 'renamed', caseId: A, via: '1' })
    await saveSet('Orient')
    expect(await findCase(sql, 'OLL', '1')).toEqual({ kind: 'renamed', caseId: A, via: '1' })
    expect(await findCase(sql, 'OLL', '2')).toEqual({ kind: 'renamed', caseId: A, via: '2' })
    expect(await findCase(sql, 'OLL', 'oll 2')).toEqual({ kind: 'current', caseId: A })
    expect((await setCaseUrlNames(sql, 'OLL')).get(A)).toBe('OLL 2')
    // Another case taking it makes it theirs.
    await saveCase(B, 'Orient 2')
    expect(await findCase(sql, 'OLL', '2')).toMatchObject({ kind: 'short', caseId: B })
  })

  it('refuses case saves that clash through a short form', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1', ['Fish'])
    await saveCase(B, '2')
    for (const [name, other] of [['1', A], ['OLL 2', B], ['OLL Fish', A]] as const) {
      expect(await tryCase(C, name), name).toMatchObject({ ok: false, reason: 'shortFormClash', clash: { caseId: other } })
    }
    expect(await tryCase(C, 'Z', ['1'])).toMatchObject({ ok: false, reason: 'shortFormClash' })
    expect(await tryCase(C, `OLL ${B}`)).toMatchObject({ ok: false, reason: 'shortFormClash', clash: { kind: 'id', caseId: B } })
    await saveCase(C, 'OLL 3')
  })

  it('refuses a restore that would clash', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1')
    await saveCase(A, 'OLL 4')
    await saveCase(B, '1')
    expect(await tryCase(A, 'OLL 1')).toMatchObject({ ok: false, reason: 'shortFormClash', clash: { caseId: B } })
  })

  it('refuses set saves that would make two cases\' short forms clash', async () => {
    await saveCase(A, 'OLL 1')
    await saveCase(B, 'Orient 1')
    await saveSet('OLL')
    expect(await trySet('OLL', ['Orient'])).toEqual({ ok: false, reason: 'shortFormClash', clash: { kind: 'short', address: '1', caseIds: [B, A] } })
    expect(await trySet('Orient', ['OLL'])).toMatchObject({ ok: false, reason: 'shortFormClash' })
    await saveSet('Orient') // swapping one for the other is fine
    expect(await trySet('Orient', ['OLL'])).toMatchObject({ ok: false, reason: 'shortFormClash' })
  })

  it('refuses set saves that would make a short form equal another case\'s name, alias or id', async () => {
    await saveCase(A, 'OLL 1', ['Fresh Two', `New ${C.toUpperCase()}`])
    await saveCase(B, '1', ['two'])
    expect(await trySet('OLL')).toEqual({ ok: false, reason: 'shortFormClash', clash: { kind: 'name', address: '1', caseIds: [A, B] } })
    expect(await trySet('Fresh')).toMatchObject({ ok: false, clash: { kind: 'name', address: 'Two', caseIds: [A, B] } })
    expect(await trySet('New')).toMatchObject({ ok: false, clash: { kind: 'id', caseIds: [A, C] } })
    await saveSet('Other')
  })

  it('sends a former URL to the case that most recently held it, as a name or short form', async () => {
    await saveSet('OLL')
    await saveCase(A, '9')
    await saveCase(A, 'Former Full')
    await saveCase(B, 'OLL 9')
    expect(await findCase(sql, 'OLL', '9')).toMatchObject({ kind: 'short', caseId: B })
    await saveCase(B, 'Recent Owner')
    expect(await findCase(sql, 'OLL', '9')).toEqual({ kind: 'renamed', caseId: B, via: '9' })
    await saveCase(C, '9')
    await saveCase(C, 'Latest')
    expect(await findCase(sql, 'OLL', '9')).toEqual({ kind: 'renamed', caseId: C, via: '9' })
  })

  it('refuses a new short-form claim on an address the case held in another way', async () => {
    await saveCase(A, 'Fresh 72')
    await saveCase(B, '72')
    await forceSet('OLL', ['Fresh'])
    expect(await tryCase(B, 'OLL 72')).toMatchObject({ ok: false, reason: 'shortFormClash', clash: { address: '72', caseId: A } })
    await saveCase(B, '72', [], 'Only the text changes.')
    await saveCase(A, 'Fresh 72', [], 'Only the text changes.')
  })

  it('gives an id in any capitalization to its own case over a short form', async () => {
    await saveCase(A, `Fresh ${B.toUpperCase()}`)
    await forceSet('Fresh')
    for (const spelling of [B.toUpperCase(), B.charAt(0).toUpperCase() + B.slice(1)]) {
      expect(await findCase(sql, 'OLL', spelling), spelling).toEqual({ kind: 'id', caseId: B })
    }
    expect((await setCaseUrlNames(sql, 'OLL')).get(A)).toBe(`Fresh ${B.toUpperCase()}`)
    await saveCase(A, 'Gone')
    expect(await findCase(sql, 'OLL', B.toUpperCase())).toEqual({ kind: 'id', caseId: B })
  })

  it('lets a full name beat a short form left from before, and still lets that case be edited', async () => {
    await saveCase(A, 'OLL 1')
    await saveCase(B, '1')
    await forceSet('OLL')
    expect(await findCase(sql, 'OLL', '1')).toEqual({ kind: 'current', caseId: B })
    expect((await setCaseUrlNames(sql, 'OLL')).get(A)).toBe('OLL 1')
    await saveCase(A, 'OLL 1', [], 'Some text.')
    await saveCase(B, '1', [], 'Some text.')
    await saveSet('OLL', [], 'The set\'s text can change too.')
  })

  it('looks up former URLs with revision ids past the range of an int', async () => {
    await sql`alter table revisions alter column id restart with 2147483648`
    await saveSet('OLL')
    await saveCase(A, 'OLL 1')
    await saveCase(A, 'OLL 2')
    expect(await findCase(sql, 'OLL', '1')).toEqual({ kind: 'renamed', caseId: A, via: '1' })
    expect(await findCase(sql, 'OLL', 'unknown')).toBeUndefined()
  })

  it('keeps the extension every suite needs out of any suite\'s schema', async () => {
    const [at] = await sql<Array<{ s: string }>>`select n.nspname as s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'unaccent'`
    expect(at?.s).not.toMatch(/^test_/)
  })
})
