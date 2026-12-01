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
import { connect } from '../src/lib/server/pg'
import { hashIp } from '../src/lib/server/ip'
import { saveCaseRevision } from '../src/lib/server/case-pages'
import { EMPTY_CASE_RECORD, sameRecord, type CaseRecord } from '../src/lib/case-names'
import { saveSetRevision } from '../src/lib/server/set-pages'
import { EMPTY_SET_RECORD, sameSetRecord, type SetRecord } from '../src/lib/set-names'

const { values: a } = parseArgs({
  options: { ip: { type: 'string' }, range: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' }, apply: { type: 'boolean', default: false } }
})
if (!a.ip && !a.range && !a.since) throw new Error('Give --ip, --range or --since.')
const key = process.env.IP_HASH_KEY!
const ipHash = a.ip ? hashIp(a.ip, key).ipHash : null
const prefixHash = a.range ? hashIp(a.range, key).prefixHash : null
const since = a.since ? new Date(a.since) : null
const until = a.until ? new Date(a.until) : null

const sql = connect(process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL!, { max: 1 })
interface Rev { id: number, body: string, ip_hash: Buffer | null, ip_prefix_hash: Buffer | null, created_at: Date }
const matches = (r: Rev) =>
  ((ipHash == null) || r.ip_hash?.equals(ipHash)) &&
  ((prefixHash == null) || r.ip_prefix_hash?.equals(prefixHash)) &&
  ((since == null) || r.created_at >= since) &&
  ((until == null) || r.created_at < until)

const filtered = (alias: string) => sql`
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

let reverted = 0
for (const { alg_id, canonical } of algIds) {
  const revs = await sql<Rev[]>`select id, alg_id, body, ip_hash, ip_prefix_hash, created_at from revisions where alg_id = ${alg_id} order by id desc`
  if (!matches(revs[0]!)) { console.log(`skip   ${canonical}: someone else edited after; check its history by hand`); continue }
  // Roll back to the newest revision from someone else. If there is none, the
  // matched editor added the alg; algs can't be deleted yet, so blank its text.
  const good = revs.find((r) => !matches(r))
  const body = good?.body ?? ''
  const target = (good != null) ? `revision ${good.id}` : 'empty text (the alg itself was added in the matched edits)'
  if (body === revs[0]!.body) { console.log(`same   ${canonical}: already matches ${target}`); continue }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${canonical} → ${target}`)
  if (a.apply) {
    await sql`insert into revisions (alg_id, body, summary, kind, restores_revision_id)
              values (${alg_id}, ${body}, 'Bulk revert by an administrator', 'revert', ${good?.id ?? null})`
  }
  reverted++
}

// Case pages roll back the same way, restoring the whole record: name, aliases
// and text. A case first edited by the matched editor goes back to no record.
for (const { case_page_id, set_id, case_id } of casePages) {
  const page = `${set_id} case ${case_id}`
  const revs = await sql<Array<Rev & CaseRecord>>`
    select id, body, name, aliases, ip_hash, ip_prefix_hash, created_at from revisions where case_page_id = ${case_page_id} order by id desc`
  if (!matches(revs[0]!)) { console.log(`skip   ${page}: someone else edited after; check its history by hand`); continue }
  const good = revs.find((r) => !matches(r))
  const record: CaseRecord = (good != null) ? { name: good.name, aliases: good.aliases, body: good.body } : EMPTY_CASE_RECORD
  const target = (good != null) ? `revision ${good.id}` : 'no name or text (the matched edits made its record)'
  if (sameRecord(record, revs[0]!)) { console.log(`same   ${page}: already matches ${target}`); continue }
  if (a.apply) {
    const r = await saveCaseRevision(sql, {
      setId: set_id,
      caseId: case_id,
      baseRevisionId: revs[0]!.id,
      record,
      kind: 'revert',
      restoresRevisionId: good?.id,
      summary: 'Bulk revert by an administrator',
      editor: { ipHash: null, prefixHash: null }
    })
    if (!r.ok) {
      const why = r.reason === 'nameTaken' ? `“${r.name}” is now used by ${set_id} case ${r.caseId}` : r.reason
      console.log(`skip   ${page}: can't restore ${target} (${why}); check its history by hand`)
      continue
    }
  }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${page} → ${target}`)
  reverted++
}
// Set pages restore their whole record too: name and text.
for (const { set_page_id, set_id } of setPages) {
  const page = `set ${set_id}`
  const revs = await sql<Array<Rev & SetRecord>>`
    select id, body, name, ip_hash, ip_prefix_hash, created_at from revisions where set_page_id = ${set_page_id} order by id desc`
  if (!matches(revs[0]!)) { console.log(`skip   ${page}: someone else edited after; check its history by hand`); continue }
  const good = revs.find((r) => !matches(r))
  const record: SetRecord = (good != null) ? { name: good.name, body: good.body } : EMPTY_SET_RECORD
  const target = (good != null) ? `revision ${good.id}` : 'no name or text (the matched edits made its record)'
  if (sameSetRecord(record, revs[0]!)) { console.log(`same   ${page}: already matches ${target}`); continue }
  if (a.apply) {
    const r = await saveSetRevision(sql, {
      setId: set_id,
      baseRevisionId: revs[0]!.id,
      record,
      kind: 'revert',
      restoresRevisionId: good?.id,
      summary: 'Bulk revert by an administrator',
      editor: { ipHash: null, prefixHash: null }
    })
    if (!r.ok) {
      const why = r.reason === 'nameTaken' ? `“${r.name}” is now used by set ${r.setId}` : r.reason
      console.log(`skip   ${page}: can't restore ${target} (${why}); check its history by hand`)
      continue
    }
  }
  console.log(`${a.apply ? 'revert' : 'would revert'} ${page} → ${target}`)
  reverted++
}
const pages = algIds.length + casePages.length + setPages.length
console.log(`${pages} page(s) matched; ${a.apply ? 'reverted' : 'would revert'} ${reverted}.${a.apply ? '' : ' Add --apply to write.'}`)
await sql.end()
