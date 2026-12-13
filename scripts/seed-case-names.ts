// Admin only: give cases their standard names from scripts/data/case-names.ts
// (issue #34), one ordinary revision per case with the summary "+names", so
// they show in recent changes and can be reverted. Each entry's alg is analyzed
// to find its case. Cases that already have a name are left alone, so running
// it again writes nothing new.
//
//   npm run admin:seed-case-names            (report only)
//   npm run admin:seed-case-names -- --apply
import { parseArgs } from 'node:util'
import { analyze } from '../src/lib/analyzer'
import { SET_ID } from '../src/lib/analyzer/sets'
import { caseIdFor, listedCases, loadCaseIds } from '../src/lib/server/case-ids'
import { connect } from '../src/lib/server/pg'
import { caseRecords, findCasePage, latestCaseRevision, saveCaseRevision } from '../src/lib/server/case-pages'
import { CASE_NAMES, type CaseNameEntry } from './data/case-names'

const { values: a } = parseArgs({ options: { apply: { type: 'boolean', default: false } } })

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined) throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = connect(url, { max: 1 })
const editor = { ipHash: null, prefixHash: null }
await loadCaseIds(sql) // cases are known by the ids they were assigned

// Find every entry's case first, and stop before writing anything if one is wrong.
const resolved: Array<CaseNameEntry & { caseId: string }> = []
const seen = new Map<string, string>()
for (const e of CASE_NAMES) {
  const result = await analyze(e.alg)
  if (!result.ok) throw new Error(`${e.name}: ${result.error}`)
  const caseKey = result.analysis.sets.find((s) => s.id === SET_ID[e.set])?.caseKey
  if (caseKey === undefined) throw new Error(`${e.name}: ${e.alg} doesn't solve a ${e.set} case.`)
  const caseId = caseIdFor(SET_ID[e.set], caseKey)
  const key = `${e.set}/${caseId}`
  const other = seen.get(key)
  if (other !== undefined) throw new Error(`${e.name} and ${other} are the same ${e.set} case (${caseId}).`)
  seen.set(key, e.name)
  resolved.push({ ...e, caseId })
}
for (const set of new Set(CASE_NAMES.map((e) => e.set))) {
  const missing = (listedCases(SET_ID[set]) ?? []).filter((c) => !seen.has(`${set}/${c.id}`))
  if (missing.length > 0) console.warn(`${set}: ${missing.length} case(s) have no entry: ${missing.map((c) => c.id).join(', ')}`)
}

let written = 0
for (const set of new Set(resolved.map((e) => e.set))) {
  const records = await caseRecords(sql, SET_ID[set])
  for (const e of resolved.filter((r) => r.set === set)) {
    const current = records.get(e.caseId)
    const label = `${set} ${e.caseId} ${e.name}${e.aliases.length > 0 ? ` (${e.aliases.join(', ')})` : ''}`
    if (current?.name != null) {
      const same = current.name === e.name && current.aliases.join('\n') === e.aliases.join('\n')
      console.log(`skip  ${label}: already ${same ? 'named so' : `named ${current.name} (${current.aliases.join(', ')})`}`)
      continue
    }
    if (!a.apply) {
      console.log(`name  ${label}`)
      continue
    }
    const page = await findCasePage(sql, SET_ID[set], e.caseId)
    const latest = page !== undefined ? await latestCaseRevision(sql, page.id) : undefined
    const result = await saveCaseRevision(sql, {
      setId: SET_ID[set],
      caseId: e.caseId,
      baseRevisionId: latest?.id ?? 0,
      record: { name: e.name, aliases: e.aliases, body: latest?.body ?? '' },
      summary: '+names',
      kind: 'edit',
      editor
    })
    if (!result.ok) throw new Error(`${label}: ${JSON.stringify(result)}`)
    console.log(`named ${label}: revision ${result.id}`)
    written++
  }
}
console.log(a.apply ? `Wrote ${written} revision(s).` : 'Report only; pass --apply to write.')
await sql.end()
