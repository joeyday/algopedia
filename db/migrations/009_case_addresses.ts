// The step that fills case_addresses (see 009_case_addresses.sql): replays every
// case and set revision to give the current and former addresses. If today's
// data has addresses that clash under the rules, this throws, listing them, and
// scripts/migrate.ts rolls the migration back; fix them by hand and migrate again.
import type postgres from 'postgres'
import { rebuildAddresses } from '../../src/lib/server/case-addresses'

export default async function after (tx: postgres.TransactionSql): Promise<void> {
  // With no case or set history there is nothing to replay (and, on a fresh database, the cases' ids aren't stored yet: see 010_page_ids.ts).
  const [history] = await tx`select 1 from revisions where case_page_id is not null or set_page_id is not null limit 1`
  if (history === undefined) {
    console.log('  filled case_addresses with 0 row(s)')
    return
  }
  const count = await rebuildAddresses(tx)
  console.log(`  filled case_addresses with ${count} row(s)`)
}
