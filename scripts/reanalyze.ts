// Recomputes every alg's cached analysis with the current analyzer, under an
// advisory lock and in batches. The deploy workflow runs it after each deploy;
// by hand after bumping ANALYZER_VERSION: npm run db:reanalyze [-- --all]
import { connect } from '../src/lib/server/pg'
import { loadCaseIds } from '../src/lib/server/case-ids'
import { reanalyzeStale } from '../src/lib/server/reanalysis'
import { ANALYZER_VERSION } from '../src/lib/analyzer'

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined) throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = connect(url, { max: 2 })
try {
  await loadCaseIds(sql) // cases are known by the ids they were assigned
  const { count, ms } = await reanalyzeStale(sql, { all: process.argv.includes('--all') })
  console.log(`Reanalyzed ${count} alg(s) with analyzer v${ANALYZER_VERSION} in ${ms} ms.`)
} finally {
  await sql.end()
}
