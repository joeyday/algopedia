// The step that fills case_addresses (see 009_case_addresses.sql): replays every
// case and set revision to give the current and former addresses. If today's
// data has addresses that clash under the rules, this throws, listing them, and
// scripts/migrate.ts rolls the migration back; fix them by hand and migrate again.
import type postgres from 'postgres'
import { rebuildAddresses } from '../../src/lib/server/case-addresses'

export default async function after (tx: postgres.TransactionSql): Promise<void> {
  const count = await rebuildAddresses(tx)
  console.log(`  filled case_addresses with ${count} row(s)`)
}
