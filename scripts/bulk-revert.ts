// Admin only: roll back every page whose latest edits came from one IP
// address, one IP range, or a time window (see "Abuse controls" in
// docs/design-spec.md). Writes ordinary revert revisions, so the reverts show
// up in history and recent changes.
//
//   npm run admin:bulk-revert -- --ip 203.0.113.7 [--since 2026-11-30T00:00Z] [--until …] [--apply]
//   npm run admin:bulk-revert -- --range 203.0.113.7    (its /24 or /64)
//   npm run admin:bulk-revert -- --since 2026-11-30T08:00Z --until 2026-11-30T09:00Z
//
// Without --apply it only reports what it would do. IP hashes are kept for
// about 30 days, so older edits can only be found by time window.
import { parseArgs } from 'node:util'
import type postgres from 'postgres'
import { connect } from '../src/lib/server/pg'
import { hashIp } from '../src/lib/server/ip'
import { saveCaseRevision } from '../src/lib/server/case-pages'
import type { SetAddressClash } from '../src/lib/server/case-addresses'
import { EMPTY_CASE_RECORD, sameRecord, type CaseRecord } from '../src/lib/case-names'
import { loadCaseIds } from '../src/lib/server/case-ids'
import { saveSetRevision } from '../src/lib/server/set-pages'
import { EMPTY_SET_RECORD, sameSetRecord, type SetRecord } from '../src/lib/set-names'
import { saveMethodRevision } from '../src/lib/server/methods'
import { savePuzzleRevision } from '../src/lib/server/puzzles'
import { sameMethodRecord, type MethodRecord } from '../src/lib/method-names'
import { samePuzzleRecord, type PuzzleRecord } from '../src/lib/puzzle-names'

/** Why a restore was refused for an address. */
const addressWhy = (c: SetAddressClash): string => c.kind === 'id'
  ? `${c.setId} case ${c.caseId} would be at “${c.address}”, which is the id of case ${c.otherId}`
  : `${c.setId} case ${c.caseId} would be at “${c.address}”, which is also an address of case ${c.otherId}`

const { values: a } = parseArgs({
  options: { ip: { type: 'string' }, range: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' }, apply: { type: 'boolean', default: false } }
})
if (a.ip === undefined && a.range === undefined && a.since === undefined) throw new Error('Give --ip, --range or --since.')
const key = process.env.IP_HASH_KEY
if (key === undefined) throw new Error('Set IP_HASH_KEY.')
const ipHash = a.ip !== undefined ? hashIp(a.ip, key).ipHash : null
const prefixHash = a.range !== undefined ? hashIp(a.range, key).prefixHash : null
const since = a.since !== undefined ? new Date(a.since) : null
const until = a.until !== undefined ? new Date(a.until) : null

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined) throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = connect(url, { max: 1 })
await loadCaseIds(sql) // cases are known by the ids they were assigned
interface Rev { id: number, body: string, ip_hash: Buffer | null, ip_prefix_hash: Buffer | null, created_at: Date }
const matches = (r: Rev): boolean =>
  (ipHash == null || r.ip_hash?.equals(ipHash) === true) &&
  (prefixHash == null || r.ip_prefix_hash?.equals(prefixHash) === true) &&
  (since == null || r.created_at >= since) &&
  (until == null || r.created_at < until)

const filtered = (alias: string): postgres.PendingQuery<postgres.Row[]> => sql`
  (${ipHash}::bytea is null or ${sql(alias)}.ip_hash = ${ipHash})
  and (${prefixHash}::bytea is null or ${sql(alias)}.ip_prefix_hash = ${prefixHash})
  and (${since}::timestamptz is null or ${sql(alias)}.created_at >= ${since})
  and (${until}::timestamptz is null or ${sql(alias)}.created_at < ${until})`

const algIds = await sql<Array<{ alg_id: number, canonical: string }>>`
  select distinct r.alg_id, a.canonical from revisions r join algs a on a.id = r.alg_id where ${filtered('r')}`
const casePages = await sql<Array<{ case_page_id: number, set_id: string, case_id: string }>>`
  select distinct r.case_page_id, c.set_id, c.case_id from revisions r join case_pages c on c.id = r.case_page_id where ${filtered('r')}`
const setPages = await sql<Array<{ set_page_id: number, set_id: string }>>`
  select distinct r.set_page_id, s.set_id from revisions r join set_pages s on s.id = r.set_page_id where ${filtered('r')}`
const methodIds = await sql<Array<{ method_id: number }>>`
  select distinct r.method_id from revisions r where r.method_id is not null and ${filtered('r')}`
const puzzleIds = await sql<Array<{ puzzle_id: number }>>`
  select distinct r.puzzle_id from revisions r where r.puzzle_id is not null and ${filtered('r')}`

let reverted = 0
for (const { alg_id: algId, canonical } of algIds) {
  const revs = await sql<Rev[]>`select id, alg_id, body, ip_hash, ip_prefix_hash, created_at from revisions where alg_id = ${algId} order by id desc`
  const [latest] = revs
  if (latest === undefined || !matches(latest)) { console.log(`skip   ${canonical}: someone else edited after; check its history by hand`); continue }
  // Roll back to the newest revision from someone else. If there is none, the
  // matched editor added the alg; algs can't be deleted yet, so blank its text.
  const good = revs.find((r) => !matches(r))
  const body = good?.body ?? ''
  const target = (good != null) ? `revision ${good.id}` : 'empty text (the alg itself was added in the matched edits)'
  if (body === latest.body) { console.log(`same   ${canonical}: already matches ${target}`); continue }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${canonical} → ${target}`)
  if (a.apply) {
    await sql`insert into revisions (alg_id, body, summary, kind, restores_revision_id)
              values (${algId}, ${body}, 'Bulk revert by an administrator', 'revert', ${good?.id ?? null})`
  }
  reverted++
}

// Case pages roll back the same way, restoring the whole record: name, aliases
// and text. A case first edited by the matched editor goes back to no record.
for (const { case_page_id: casePageId, set_id: setId, case_id: caseId } of casePages) {
  const page = `${setId} case ${caseId}`
  const revs = await sql<Array<Rev & CaseRecord>>`
    select id, body, name, aliases, ip_hash, ip_prefix_hash, created_at from revisions where case_page_id = ${casePageId} order by id desc`
  const [latest] = revs
  if (latest === undefined || !matches(latest)) { console.log(`skip   ${page}: someone else edited after; check its history by hand`); continue }
  const good = revs.find((r) => !matches(r))
  const record: CaseRecord = (good != null) ? { name: good.name, aliases: good.aliases, body: good.body } : EMPTY_CASE_RECORD
  const target = (good != null) ? `revision ${good.id}` : 'no name, aliases or text (the matched edits made its record)'
  if (sameRecord(record, latest)) { console.log(`same   ${page}: already matches ${target}`); continue }
  if (a.apply) {
    const r = await saveCaseRevision(sql, {
      setId,
      caseId,
      baseRevisionId: latest.id,
      record,
      kind: 'revert',
      restoresRevisionId: good?.id,
      summary: 'Bulk revert by an administrator',
      editor: { ipHash: null, prefixHash: null }
    })
    if (!r.ok) {
      const why = r.reason === 'nameTaken'
        ? `“${r.name}” is now used by ${setId} case ${r.caseId}`
        : r.reason === 'addressClash' ? addressWhy(r.clash) : r.reason
      console.log(`skip   ${page}: can't restore ${target} (${why}); check its history by hand`)
      continue
    }
  }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${page} → ${target}`)
  reverted++
}
// Set pages restore their whole record too: name, aliases and text.
for (const { set_page_id: setPageId, set_id: setId } of setPages) {
  const page = `set ${setId}`
  const revs = await sql<Array<Rev & SetRecord>>`
    select id, body, name, aliases, ip_hash, ip_prefix_hash, created_at from revisions where set_page_id = ${setPageId} order by id desc`
  const [latest] = revs
  if (latest === undefined || !matches(latest)) { console.log(`skip   ${page}: someone else edited after; check its history by hand`); continue }
  const good = revs.find((r) => !matches(r))
  const record: SetRecord = (good != null) ? { name: good.name, aliases: good.aliases, body: good.body } : EMPTY_SET_RECORD
  const target = (good != null) ? `revision ${good.id}` : 'no name, aliases or text (the matched edits made its record)'
  if (sameSetRecord(record, latest)) { console.log(`same   ${page}: already matches ${target}`); continue }
  if (a.apply) {
    const r = await saveSetRevision(sql, {
      setId,
      baseRevisionId: latest.id,
      record,
      kind: 'revert',
      restoresRevisionId: good?.id,
      summary: 'Bulk revert by an administrator',
      editor: { ipHash: null, prefixHash: null }
    })
    if (!r.ok) {
      const why = r.reason === 'nameTaken'
        ? `“${r.name}” is now used by set ${r.setId}`
        : r.reason === 'addressClash' ? addressWhy(r.clash) : r.reason
      console.log(`skip   ${page}: can't restore ${target} (${why}); check its history by hand`)
      continue
    }
  }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${page} → ${target}`)
  reverted++
}
// Methods restore their whole record too: name, aliases, alg sets and text.
// Methods can't be deleted yet, so one the matched editor created keeps its
// name and has its aliases, sets and text blanked, like an alg's.
for (const { method_id: methodId } of methodIds) {
  const revs = await sql<Array<Rev & MethodRecord>>`
    select id, body, name, aliases, set_ids as "setIds", method_puzzle_id as "puzzleId", ip_hash, ip_prefix_hash, created_at from revisions where method_id = ${methodId} order by id desc`
  const [latest] = revs
  if (latest === undefined) continue
  const page = `method ${latest.name} (id ${methodId})`
  if (!matches(latest)) { console.log(`skip   ${page}: someone else edited after; check its history by hand`); continue }
  const good = revs.find((r) => !matches(r))
  const record: MethodRecord = (good != null)
    ? { puzzleId: good.puzzleId, name: good.name, aliases: good.aliases, setIds: good.setIds, body: good.body }
    : { puzzleId: latest.puzzleId, name: latest.name, aliases: [], setIds: [], body: '' }
  const target = (good != null) ? `revision ${good.id}` : 'no aliases, sets or text (the matched edits created it; delete it by hand if need be)'
  if (sameMethodRecord(record, latest)) { console.log(`same   ${page}: already matches ${target}`); continue }
  if (a.apply) {
    const r = await saveMethodRevision(sql, {
      methodId,
      baseRevisionId: latest.id,
      record,
      kind: 'revert',
      restoresRevisionId: good?.id,
      summary: 'Bulk revert by an administrator',
      editor: { ipHash: null, prefixHash: null }
    })
    if (!r.ok) {
      const why = r.reason === 'nameTaken' ? `“${r.name}” is now used by method ${r.otherName}` : r.reason
      console.log(`skip   ${page}: can't restore ${target} (${why}); check its history by hand`)
      continue
    }
  }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${page} → ${target}`)
  reverted++
}
// Puzzles restore their whole record too: name, aliases and text. Like methods they can't be deleted yet.
for (const { puzzle_id: puzzleId } of puzzleIds) {
  const revs = await sql<Array<Rev & PuzzleRecord>>`
    select id, body, name, aliases, ip_hash, ip_prefix_hash, created_at from revisions where puzzle_id = ${puzzleId} order by id desc`
  const [latest] = revs
  if (latest === undefined) continue
  const page = `puzzle ${latest.name} (id ${puzzleId})`
  if (!matches(latest)) { console.log(`skip   ${page}: someone else edited after; check its history by hand`); continue }
  const good = revs.find((r) => !matches(r))
  const record: PuzzleRecord = (good != null)
    ? { name: good.name, aliases: good.aliases, body: good.body }
    : { name: latest.name, aliases: [], body: '' }
  const target = (good != null) ? `revision ${good.id}` : 'no aliases or text (the matched edits created it; delete it by hand if need be)'
  if (samePuzzleRecord(record, latest)) { console.log(`same   ${page}: already matches ${target}`); continue }
  if (a.apply) {
    const r = await savePuzzleRevision(sql, {
      puzzleId,
      baseRevisionId: latest.id,
      record,
      kind: 'revert',
      restoresRevisionId: good?.id,
      summary: 'Bulk revert by an administrator',
      editor: { ipHash: null, prefixHash: null }
    })
    if (!r.ok) {
      const why = r.reason === 'nameTaken' ? `“${r.name}” is now used by puzzle ${r.otherName}` : r.reason
      console.log(`skip   ${page}: can't restore ${target} (${why}); check its history by hand`)
      continue
    }
  }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${page} → ${target}`)
  reverted++
}
const pages = algIds.length + casePages.length + setPages.length + methodIds.length + puzzleIds.length
console.log(`${pages} page(s) matched; ${a.apply ? 'reverted' : 'would revert'} ${reverted}.${a.apply ? '' : ' Add --apply to write.'}`)
await sql.end()
