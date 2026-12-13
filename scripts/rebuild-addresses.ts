// Rebuild the table of case addresses from history: replay every case and set
// revision in order, under the groupings in src/lib/analyzer/sets.ts as they are
// now (see "Case addresses" in docs/design-spec.md). Run it after changing the
// groupings in code, since saves only keep the table in line with names; paths
// that only the old groupings gave are dropped, not kept as former. The
// 009_case_addresses migration runs it too. It fails, changing nothing, if cases
// in today's data would have the same address; fix those by hand and run it again.
//
//   npm run admin:rebuild-addresses
import { loadCaseIds } from '../src/lib/server/case-ids'
import { connect } from '../src/lib/server/pg'
import { rebuildAddresses } from '../src/lib/server/case-addresses'

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined || url === '') throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = connect(url, { max: 1 })
try {
  await loadCaseIds(sql)
  const count = await sql.begin(async (tx) => await rebuildAddresses(tx))
  console.log(`Rebuilt the table of case addresses: ${count} row(s).`)
} finally {
  await sql.end()
}
