// Recomputes every alg's cached analysis with the current analyzer. Run after
// bumping ANALYZER_VERSION: npm run db:reanalyze
import { connect } from '../src/lib/server/pg'
import { reanalyze, type AlgRow } from '../src/lib/server/algs'
import { ANALYZER_VERSION } from '../src/lib/analyzer'

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined) throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = connect(url, { max: 1 })
const all = process.argv.includes('--all')
const rows = await sql<AlgRow[]>`select id, canonical, created_at, analysis, analyzer_version from algs
                                 where ${all} or analyzer_version < ${ANALYZER_VERSION} order by id`
for (const row of rows) await reanalyze(sql, row)
console.log(`Reanalyzed ${rows.length} alg(s) with analyzer v${ANALYZER_VERSION}.`)
await sql.end()
