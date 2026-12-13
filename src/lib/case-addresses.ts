// Case addresses: the paths below /puzzle/<puzzle>/set/<set>/ that reach a case (see "Case
// addresses" in docs/design-spec.md). A case's addresses come from its name and
// aliases, with the set's name cut from the front and then the name of each
// group on its path, and with the segments of those groups in front. They are
// stored (the `case_addresses` table), so working them out is only needed when
// a name changes. This is the pure part: what a set's addresses are, which two
// of them clash, and what changes in the table when they change.
import { allNames, cleanName, type CaseRecord } from './case-names'
import { caseKey, stripPrefix } from './case-urls'

/** The segment of the skip group, which has no grouping case. */
export const SKIP_SEGMENT = 'skip'

/** A group on the way to a case: the segment its path spells, and the names a case's name can start with there. */
export interface GroupOnPath {
  segment: string
  names: readonly string[]
}

/** What a case's addresses are worked out from. */
export interface AddressedCase {
  caseId: string
  name: string | null
  aliases: readonly string[]
  /** The groups of its path, outermost first: one for each level of group pages. */
  groups: readonly GroupOnPath[]
}

/** One way to reach a case, in the table's terms. */
export interface Address {
  caseId: string
  /** The lookup key: the path's segments compared as case names are, joined by slashes. */
  key: string
  /** The path as it's spelled (spaces, not underscores), segments joined by slashes. */
  spelling: string
  /** Whether it's the case's canonical URL, and not an alias. */
  canonical: boolean
}

/** A row of the table: an address, and whether its case still claims it. */
export type StoredAddress = Address & { current: boolean }

const join = (segments: readonly string[]): string => segments.join('/')

/**
 * The last segment of the address a name gives a case: the name with the set's
 * names cut from its front (where it starts with one), and then the names of
 * each group on its path in turn.
 */
export function addressName (name: string, setNames: readonly string[], groups: readonly Pick<GroupOnPath, 'names'>[] = []): string {
  let rest = cleanName(name)
  for (const names of [setNames, ...groups.map((g) => g.names)]) rest = stripPrefix(rest, names) ?? rest
  return rest
}

/** The groups' segments, then the rest, as an address spells them. */
export function addressOf (groups: readonly GroupOnPath[], rest: string): Pick<Address, 'key' | 'spelling'> {
  const segments = [...groups.map((g) => g.segment), rest]
  return { key: join(segments.map(caseKey)), spelling: join(segments) }
}

/** A case's current addresses, its canonical one first: one for its name and one for each alias. A name that leads to the same address as an earlier one adds nothing. */
export function caseAddresses (c: AddressedCase, setNames: readonly string[]): Address[] {
  const out = new Map<string, Address>()
  for (const name of allNames({ name: c.name, aliases: [...c.aliases] })) {
    const { key, spelling } = addressOf(c.groups, addressName(name, setNames, c.groups))
    if (!out.has(key)) out.set(key, { caseId: c.caseId, key, spelling, canonical: name === c.name })
  }
  return [...out.values()]
}

/**
 * What a record's names give as a group's segment and the names under it in
 * the grouping set: the grouping case's canonical address (its name with the
 * set's names cut from it), or its id when it has no name or the address would
 * read as the skip group; and its names, in full and with the set's names cut.
 */
export function groupOnPath (caseId: string, record: Pick<CaseRecord, 'name' | 'aliases'> | undefined, groupingSetNames: readonly string[]): GroupOnPath {
  const names = record !== undefined ? allNames(record) : []
  const address = record?.name != null ? addressName(record.name, groupingSetNames) : ''
  return {
    segment: address !== '' && caseKey(address) !== SKIP_SEGMENT ? address : caseId,
    names: [...new Set(names.flatMap((n) => [n, stripPrefix(n, groupingSetNames)].filter((x): x is string => x !== undefined)))]
  }
}

/** The group of the skip: it has no grouping case, so no names. */
export const SKIP_GROUP: GroupOnPath = { segment: SKIP_SEGMENT, names: [] }

/** Two cases that would have the same address, or an address that is another case's id. */
export interface AddressClash {
  kind: 'taken' | 'id'
  /** The address as its new claimant spells it. */
  address: string
  /** The case that would newly claim it. */
  caseId: string
  /** The case that has it, or whose id it is. */
  otherId: string
}

/**
 * Every one of a set's new addresses (`wanted`) that would be another case's
 * address or id. Only a claim that isn't already in the table counts (`stored`
 * says what is, by key), so a case's own unchanged addresses are no clash with
 * themselves. The table holds one row per key, so two cases can't both hold an
 * address, and a case that doesn't hold a wanted one is a new claim on it. A
 * clash can't stand in the table: the migration and `rebuildAddresses` refuse to
 * write one. `caseIds` are the ids of the set's cases, which an address may not
 * end in, since an id always opens its own case.
 */
export function addressClashes (
  wanted: readonly Address[],
  stored: ReadonlyMap<string, StoredAddress>,
  caseIds: Iterable<string> = []
): AddressClash[] {
  const isNew = (a: Address): boolean => {
    const was = stored.get(a.key)
    return was?.current !== true || was.caseId !== a.caseId
  }
  const ids = new Map([...caseIds].map((id) => [caseKey(id), id]))
  const holder = new Map<string, Address>()
  const out: AddressClash[] = []
  for (const a of wanted) {
    // An id is a whole path, or the last segment of one below the groups: `S/<id>` is where the case with that id is.
    const id = ids.get(a.key.slice(a.key.lastIndexOf('/') + 1))
    if (id !== undefined && id !== a.caseId && isNew(a)) out.push({ kind: 'id', address: a.spelling, caseId: a.caseId, otherId: id })
    const other = holder.get(a.key)
    if (other === undefined) {
      holder.set(a.key, a)
    } else if (other.caseId !== a.caseId && (isNew(a) || isNew(other))) {
      const [mine, theirs] = isNew(a) ? [a, other] : [other, a]
      out.push({ kind: 'taken', address: mine.spelling, caseId: mine.caseId, otherId: theirs.caseId })
    }
  }
  return out
}

/** What it takes to bring a set's rows of the table in line with the addresses its cases have now. */
export interface AddressChanges {
  /** Addresses to write as current, over any row at their key. */
  claim: Address[]
  /** Keys of current rows nobody claims any more, which become former. */
  release: string[]
}

/**
 * The changes from the stored rows of a set to the addresses its cases now
 * have. A former address stays until another claims it (a current claim beats a
 * former one), and a current one that nobody claims becomes former. When two
 * cases want one key (which history can show, though the rules refuse it now), the first wins.
 */
export function addressChanges (stored: ReadonlyMap<string, StoredAddress>, wanted: readonly Address[]): AddressChanges {
  const next = new Map<string, Address>()
  for (const a of wanted) if (!next.has(a.key)) next.set(a.key, a)
  const claim = [...next.values()].filter((a) => {
    const was = stored.get(a.key)
    return was === undefined || !was.current || was.caseId !== a.caseId || was.spelling !== a.spelling || was.canonical !== a.canonical
  })
  const release = [...stored.values()].filter((r) => r.current && !next.has(r.key)).map((r) => r.key)
  return { claim, release }
}

/** The stored rows after the changes, as the database would hold them. */
export function applyChanges (stored: Map<string, StoredAddress>, { claim, release }: AddressChanges): void {
  for (const key of release) {
    const row = stored.get(key)
    if (row !== undefined) stored.set(key, { ...row, current: false, canonical: false })
  }
  for (const a of claim) stored.set(a.key, { ...a, current: true })
}
