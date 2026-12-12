// Case ids (see "Page ids" in docs/design-spec.md). A case is a page like any
// other: its id is assigned once, when the case first exists for the site, and
// stored in its `case_pages` row beside its key (the masked-state key the
// analyzer computes, unique within its set). Nothing here, or anywhere, works an
// id out from a key: a key is looked up, and a case that has none yet is given a
// random id by `assignPageId`.
//
// A set the engine lists has a row for every case from the start (the migration
// made them, and `ensureListedCases` makes any a set gains later). An unlisted
// set's (F2L) rows are made when an alg first solves the case: by `createAlg`, or
// by reanalysis. Reading a page never makes one.
//
// The synchronous helpers (`caseIdFor`, `listedCases`, `caseGroupIds`) read a
// process-wide table of every row's key and id, loaded once at startup
// (`loadCaseIds`, from ./db) and added to as rows are made. It can only grow,
// since a (set, key) never gets another id, so it is never stale in a way that
// matters; a listed case that isn't in it is a bug and throws.
import type postgres from 'postgres'
import { caseGroupKeys, enumerateCases, type CaseInfo } from '../analyzer/cases'
import type { Analysis, StoredAnalysis } from '../analyzer'
import { ALG_SETS, type AlgSetId } from '../analyzer/sets'
import { assignPageId, registerPageIds } from './page-ids'

type Sql = postgres.Sql | postgres.TransactionSql | postgres.ReservedSql

/** A case the engine lists, with the id it was assigned. */
export type ListedCase = CaseInfo & { id: string }

let idByKey = new Map<string, Map<string, string>>() // set id → case key → case id
let listed = new Map<string, ListedCase[] | null>()
let groups = new Map<string, ReadonlyMap<string, string | null>>()

function forget (): void {
  listed = new Map()
  groups = new Map()
}

/** Replace the table of known cases. Startup and tests do this; everything else only `remember`s. */
export function setCaseIds (rows: ReadonlyArray<{ setId: string, key: string, id: string }>): void {
  idByKey = new Map()
  for (const r of rows) idByKey.set(r.setId, (idByKey.get(r.setId) ?? new Map<string, string>()).set(r.key, r.id))
  forget()
}

function remember (setId: string, key: string, id: string): void {
  const known = idByKey.get(setId) ?? new Map<string, string>()
  const was = known.get(key)
  if (was !== undefined && was !== id) throw new Error(`${setId} case ${key} already has the id ${was}, not ${id}.`)
  idByKey.set(setId, known.set(key, id))
  if (was === undefined) forget()
}

/** Load every case's key and id from the database. */
export async function loadCaseIds (sql: Sql): Promise<void> {
  const rows = await sql<Array<{ set_id: string, case_key: string, case_id: string }>>`select set_id, case_key, case_id from case_pages`
  setCaseIds(rows.map((r) => ({ setId: r.set_id, key: r.case_key, id: r.case_id })))
}

/** The id a case was assigned, if this process knows it. */
export const findCaseId = (setId: string, key: string): string | undefined => idByKey.get(setId)?.get(key)

/** The id of a case that must already have one (every case of a listed set does); throws if it doesn't, never works one out. */
export function caseIdFor (setId: string, key: string): string {
  const id = findCaseId(setId, key)
  if (id === undefined) throw new Error(`No id is stored for the ${setId} case ${key}. Its row should have been made when the set's cases were registered (ensureListedCases), and loaded (loadCaseIds).`)
  return id
}

/** Every case of a set the engine lists, most likely first, with its stored id; null for a set it doesn't list. */
export function listedCases (setId: AlgSetId): ListedCase[] | null {
  if (!listed.has(setId)) {
    const all = enumerateCases(setId)
    listed.set(setId, all === null ? null : all.cases.map((c) => ({ ...c, id: caseIdFor(setId, c.key) })))
  }
  return listed.get(setId) ?? null
}

/** `caseGroupKeys` by case id: which case of `groupSetId` each case of `setId` makes, null for the grouping set's skip. */
export function caseGroupIds (setId: AlgSetId, groupSetId: AlgSetId): ReadonlyMap<string, string | null> {
  const cacheKey = `${setId}/${groupSetId}`
  let found = groups.get(cacheKey)
  if (found === undefined) {
    found = new Map([...caseGroupKeys(setId, groupSetId)].map(([key, group]) => [caseIdFor(setId, key), group === null ? null : caseIdFor(groupSetId, group)]))
    groups.set(cacheKey, found)
  }
  return found
}

const inTransaction = (sql: Sql): boolean => 'savepoint' in sql

/**
 * Give a case that has no row yet one, with a random id: the case is created
 * now. Where a writer got there first, its row stands and the id taken here goes
 * back unused. `generate` is only replaced in tests.
 */
export async function createCase (sql: Sql, setId: string, key: string, generate?: () => string): Promise<string> {
  const id = await assignPageId(sql, 'case', generate)
  const [row] = await sql<Array<{ case_id: string }>>`
    insert into case_pages (set_id, case_key, case_id) values (${setId}, ${key}, ${id})
    on conflict (set_id, case_key) do nothing returning case_id`
  if (row === undefined) {
    await sql`delete from pages where id = ${id}`
    const [existing] = await sql<Array<{ case_id: string }>>`select case_id from case_pages where set_id = ${setId} and case_key = ${key}`
    if (existing === undefined) throw new Error(`Inserting the ${setId} case ${key} conflicted, but it can't be found.`)
    if (!inTransaction(sql)) remember(setId, key, existing.case_id)
    return existing.case_id
  }
  // Inside a transaction the row may yet be rolled back, so the table learns of it when it is read after.
  if (!inTransaction(sql)) remember(setId, key, id)
  return id
}

/** The id of a case: the one it has, or, with `create`, a new one if it has none. Undefined for a case with none that isn't to be created. */
export async function resolveCase (sql: Sql, setId: string, key: string, create: boolean): Promise<string | undefined> {
  const known = findCaseId(setId, key)
  if (known !== undefined) return known
  const [row] = await sql<Array<{ case_id: string }>>`select case_id from case_pages where set_id = ${setId} and case_key = ${key}`
  if (row !== undefined) {
    if (!inTransaction(sql)) remember(setId, key, row.case_id)
    return row.case_id
  }
  return create ? await createCase(sql, setId, key) : undefined
}

/** The ids of the cases an analysis puts an alg in, by set id; with `create`, a case that has none gets one, and without it is left out. */
export async function caseIdsOf (sql: Sql, analysis: Pick<Analysis, 'sets'>, create: boolean): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  for (const s of analysis.sets) {
    const id = await resolveCase(sql, s.id, s.caseKey, create)
    if (id !== undefined) ids.set(s.id, id)
  }
  return ids
}

/** An analysis as it is stored: each case known by its id, which it gets now if it hasn't one. */
export async function storedAnalysis (sql: Sql, analysis: Analysis): Promise<StoredAnalysis> {
  const ids = await caseIdsOf(sql, analysis, true)
  return {
    ...analysis,
    sets: analysis.sets.map(({ caseKey, ...s }) => ({ ...s, caseId: ids.get(s.id) ?? (() => { throw new Error(`No id for the ${s.id} case ${caseKey}.`) })() }))
  }
}

/**
 * Make sure every case of every set the engine lists has its row, as the
 * migration made them: a set that gains listed cases later has them registered
 * here at startup. Then load the table. New cases get random ids.
 */
export async function ensureListedCases (sql: Sql): Promise<void> {
  const have = await sql<Array<{ set_id: string, case_key: string }>>`select set_id, case_key from case_pages`
  const known = new Set(have.map((r) => `${r.set_id}\n${r.case_key}`))
  for (const set of ALG_SETS) {
    for (const c of enumerateCases(set.id)?.cases ?? []) if (!known.has(`${set.id}\n${c.key}`)) await createCase(sql, set.id, c.key)
  }
  await loadCaseIds(sql)
}

/** Record the pages the code itself defines: every built-in set, and every case the engine lists (an unlisted set's are made as algs that solve them are added). Safe to run again. */
export async function ensureBuiltInPages (sql: Sql): Promise<void> {
  await registerPageIds(sql, 'set', ALG_SETS.map((s) => s.id))
  await ensureListedCases(sql)
}
