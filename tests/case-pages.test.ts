// Case URLs and the checks on saves, against Postgres. Like the search tests,
// these run only when SEARCH_TEST_DATABASE_URL names a database to build a
// throwaway schema in, which is dropped afterwards.
import { readdirSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import type postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { enumerateCases } from '../src/lib/analyzer/cases'
import { connect } from '../src/lib/server/pg'
import { findCase, latestCaseRevision, findCasePage, saveCaseRevision, setCaseUrlNames, type SaveCaseResult } from '../src/lib/server/case-pages'
import { findSetPage, latestSetRevision, saveSetRevision, type SaveSetResult } from '../src/lib/server/set-pages'

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }
const [A = '', B = '', C = ''] = (enumerateCases('OLL')?.cases ?? []).map((c) => c.id)

describe.skipIf(url === undefined)('case short forms in the database', () => {
  const schema = `test_cases_${Date.now()}_${randomBytes(3).toString('hex')}`
  let admin: postgres.Sql<{ bigint: number }>
  let sql: postgres.Sql<{ bigint: number }>

  beforeAll(async () => {
    if (url === undefined) return
    admin = connect(url, { max: 1 })
    await admin.unsafe(`create schema ${schema}`)
    sql = connect(url, { max: 1, searchPath: `${schema},public` })
    const dir = new URL('../db/migrations/', import.meta.url)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await sql.unsafe(readFileSync(new URL(f, dir), 'utf8'))
  }, 120_000)

  beforeEach(async () => {
    await sql`truncate revisions, case_pages, set_pages cascade`
  })

  afterAll(async () => {
    if (url === undefined) return
    await sql.end()
    await admin.unsafe(`drop schema if exists ${schema} cascade`)
    await admin.end()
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
    expect(await trySet('OLL', ['Orient'])).toEqual({ ok: false, reason: 'shortFormClash', address: '1', caseIds: [A, B] })
    expect(await trySet('Orient', ['OLL'])).toMatchObject({ ok: false, reason: 'shortFormClash' })
    await saveSet('Orient') // swapping one for the other is fine
    expect(await trySet('Orient', ['OLL'])).toMatchObject({ ok: false, reason: 'shortFormClash' }) // as restoring an old set record would
  })

  it('lets a full name beat a short form a set rename made, and still lets that case be edited', async () => {
    await saveCase(A, 'OLL 1')
    await saveCase(B, '1')
    await saveSet('OLL')
    expect(await findCase(sql, 'OLL', '1')).toEqual({ kind: 'current', caseId: B })
    expect((await setCaseUrlNames(sql, 'OLL')).get(A)).toBe('OLL 1')
    await saveCase(A, 'OLL 1', [], 'Some text.')
    await saveCase(B, '1', [], 'Some text.')
  })
})
