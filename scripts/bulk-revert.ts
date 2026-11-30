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
import { parseArgs } from "node:util";
import { connect } from "../src/lib/server/pg";
import { hashIp } from "../src/lib/server/ip";

const { values: a } = parseArgs({
  options: { ip: { type: "string" }, range: { type: "string" }, since: { type: "string" }, until: { type: "string" }, apply: { type: "boolean", default: false } },
});
if (!a.ip && !a.range && !a.since) throw new Error("Give --ip, --range or --since.");
const key = process.env.IP_HASH_KEY!;
const ipHash = a.ip ? hashIp(a.ip, key).ipHash : null;
const prefixHash = a.range ? hashIp(a.range, key).prefixHash : null;
const since = a.since ? new Date(a.since) : null;
const until = a.until ? new Date(a.until) : null;

const sql = connect(process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL!, { max: 1 });
type Rev = { id: number; alg_id: number; body: string; ip_hash: Buffer | null; ip_prefix_hash: Buffer | null; created_at: Date };
const matches = (r: Rev) =>
  (!ipHash || r.ip_hash?.equals(ipHash)) &&
  (!prefixHash || r.ip_prefix_hash?.equals(prefixHash)) &&
  (!since || r.created_at >= since) &&
  (!until || r.created_at < until);

const algIds = await sql<{ alg_id: number; canonical: string }[]>`
  select distinct r.alg_id, a.canonical from revisions r join algs a on a.id = r.alg_id
  where (${ipHash}::bytea is null or r.ip_hash = ${ipHash})
    and (${prefixHash}::bytea is null or r.ip_prefix_hash = ${prefixHash})
    and (${since}::timestamptz is null or r.created_at >= ${since})
    and (${until}::timestamptz is null or r.created_at < ${until})`;

let reverted = 0;
for (const { alg_id, canonical } of algIds) {
  const revs = await sql<Rev[]>`select id, alg_id, body, ip_hash, ip_prefix_hash, created_at from revisions where alg_id = ${alg_id} order by id desc`;
  if (!matches(revs[0]!)) { console.log(`skip   ${canonical}: someone else edited after; check its history by hand`); continue; }
  // Roll back to the newest revision from someone else. If there is none, the
  // matched editor added the alg; algs can't be deleted yet, so blank its text.
  const good = revs.find((r) => !matches(r));
  const body = good?.body ?? "";
  const target = good ? `revision ${good.id}` : "empty text (the alg itself was added in the matched edits)";
  if (body === revs[0]!.body) { console.log(`same   ${canonical}: already matches ${target}`); continue; }
  console.log(`${a.apply ? "revert" : "would revert"} ${canonical} → ${target}`);
  if (a.apply) {
    await sql`insert into revisions (alg_id, body, summary, kind, restores_revision_id)
              values (${alg_id}, ${body}, 'Bulk revert by an administrator', 'revert', ${good?.id ?? null})`;
  }
  reverted++;
}
console.log(`${algIds.length} page(s) matched; ${a.apply ? "reverted" : "would revert"} ${reverted}.${a.apply ? "" : " Add --apply to write."}`);
await sql.end();
