import { describe, expect, it } from 'vitest'
import { clientIp, hashIp, networkPrefix } from '../src/lib/server/ip'
import { disallowedLinks, isAllowedLink, renderMarkdown } from '../src/lib/markdown'
import { algPath, algSlug, casePath, setPath, slugToInput } from '../src/lib/alg-url'
import { SET_ID } from '../src/lib/analyzer/sets'
import { methodDiffFields } from '../src/lib/ui/method-diff'
import { parseSetAliases, sameSetRecord, setIdForName, setLabel, setNameClash, setNameProblem } from '../src/lib/set-names'
import {
  allMethodNames, isCanonicalSlug, methodKey, methodNameClash, methodNameFromSlug, methodNameProblem, methodPath, methodRoute, methodsUsingSet, parseMethodAliases, parseSetIds, sameMethodRecord
} from '../src/lib/method-names'
import { caseKey, caseNameProblem, decodeSegment, parseCaseAliases, routable, stripPrefix } from '../src/lib/case-urls'
import {
  SKIP_GROUP, addressChanges, addressClashes, addressName, applyChanges, caseAddresses, groupOnPath, type Address, type StoredAddress
} from '../src/lib/case-addresses'
import { cleanName, EMPTY_CASE_RECORD, nameClash, nameKey, nameProblem, parseAliases, sameRecord } from '../src/lib/case-names'

/** A puzzle's path: where every set, case and method page is. */
const P = '/puzzle/3x3x3'

describe('IP hashing', () => {
  it('uses /24 and /64 prefixes', () => {
    expect(networkPrefix('203.0.113.7')).toBe('203.0.113.0/24')
    expect(networkPrefix('::ffff:203.0.113.7')).toBe('203.0.113.0/24')
    expect(networkPrefix('2001:db8::1')).toBe('2001:0db8:0000:0000::/64')
  })
  it('is keyed, stable, and groups a range', () => {
    const a = hashIp('203.0.113.7', 'k1'); const b = hashIp('203.0.113.9', 'k1'); const c = hashIp('203.0.113.7', 'k2')
    expect(a.ipHash.equals(hashIp('::ffff:203.0.113.7', 'k1').ipHash)).toBe(true)
    expect(a.ipHash.equals(b.ipHash)).toBe(false)
    expect(a.prefixHash.equals(b.prefixHash)).toBe(true)
    expect(a.ipHash.equals(c.ipHash)).toBe(false)
    expect(hashIp('2001:db8::1', 'k').ipHash.equals(hashIp('2001:0DB8:0:0:0:0:0:1', 'k').ipHash)).toBe(true)
  })
  it('trusts only the configured number of proxies', () => {
    const req = new Request('http://x/', { headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 10.0.0.1' } })
    expect(clientIp(req, '10.0.0.2', 0)).toBe('10.0.0.2')
    expect(clientIp(req, '10.0.0.2', 2)).toBe('203.0.113.7')
  })
})

describe('community text links', () => {
  it('allows only listed sites and internal paths', () => {
    expect(isAllowedLink('https://www.youtube.com/watch?v=x')).toBe(true)
    expect(isAllowedLink('https://youtu.be/x')).toBe(true)
    expect(isAllowedLink('https://birdflu.lar5.com/?pos=x')).toBe(true)
    expect(isAllowedLink('https://lar5.com/')).toBe(false)
    expect(isAllowedLink("/alg/R_U_R'")).toBe(true)
    expect(isAllowedLink('https://evil.example/')).toBe(false)
    expect(isAllowedLink('https://youtube.com.evil.example/')).toBe(false)
    expect(isAllowedLink('//evil.example/')).toBe(false)
    expect(isAllowedLink('javascript:alert(1)')).toBe(false)
  })
  it('finds disallowed links, including bare URLs', () => {
    expect(disallowedLinks('[a](https://evil.example) <https://spam.example> https://bare.example and [ok](https://youtu.be/x)'))
      .toEqual(['https://evil.example', 'https://spam.example', 'https://bare.example'])
  })
  it('renders safely', () => {
    const html = renderMarkdown('<script>x</script> [v](https://youtu.be/x) ![i](https://youtu.be/i.png)')
    expect(html).not.toContain('<script>')
    expect(html).toContain('rel="ugc nofollow"')
    expect(html).not.toContain('<img')
  })
})

describe('alg URLs', () => {
  it('round-trips', () => {
    expect(algSlug('y R U R′ [y′]')).toBe("y_R_U_R'_[y']")
    expect(algPath('y R U R′ [y′]')).toBe("/alg/y_R_U_R'_%5By'%5D")
    expect(slugToInput("y_R_U_R'_[y']")).toBe("y R U R' [y']")
  })
})

describe('case names', () => {
  it('cleans names and compares them loosely', () => {
    expect(cleanName('  T\u0000 perm\n ')).toBe('T perm')
    expect(nameKey('H-PERM')).toBe(nameKey(' h-perm '))
    expect(nameKey('T perm')).not.toBe(nameKey('T-perm'))
  })
  it('parses aliases one per line, dropping blanks, duplicates and the canonical name', () => {
    expect(parseAliases('Tperm\n\n  t-perm \nTPERM\nT\n', 'T-perm')).toEqual(['Tperm', 'T'])
    expect(parseAliases('', null)).toEqual([])
  })
  it("finds problems in a record's own names", () => {
    expect(nameProblem({ name: null, aliases: ['T'] })).toEqual({ kind: 'aliasesWithoutName' })
    expect(nameProblem({ name: 'x'.repeat(61), aliases: [] })).toEqual({ kind: 'tooLong', name: 'x'.repeat(61) })
    expect(nameProblem({ name: 'T-perm', aliases: Array.from({ length: 31 }, (_, i) => `a${i}`) })).toEqual({ kind: 'tooManyAliases' })
    expect(nameProblem({ name: 'T-perm', aliases: ['T'] })).toBeUndefined()
    expect(nameProblem(EMPTY_CASE_RECORD)).toBeUndefined()
  })
  it('keeps names unique within a set, canonical or alias', () => {
    const others: Array<[string, { name: string | null, aliases: string[] }]> = [['abc', { name: 'H-perm', aliases: ['H'] }], ['def', { name: null, aliases: [] }]]
    expect(nameClash({ name: 'Z-perm', aliases: ['h'] }, others)).toEqual({ name: 'h', caseId: 'abc' })
    expect(nameClash({ name: 'h-perm', aliases: [] }, others)).toEqual({ name: 'h-perm', caseId: 'abc' })
    expect(nameClash({ name: 'Z-perm', aliases: ['Z'] }, others)).toBeUndefined()
  })
  it('compares whole records', () => {
    expect(sameRecord({ name: 'T', aliases: ['a'], body: 'x' }, { name: 'T', aliases: ['a'], body: 'x' })).toBe(true)
    expect(sameRecord({ name: 'T', aliases: ['a'], body: 'x' }, { name: 'T', aliases: [], body: 'x' })).toBe(false)
  })
  it('names case pages by path, with views as a query', () => {
    expect(casePath(P, 'PLL', 'abc', 'action=edit')).toBe('/puzzle/3x3x3/set/PLL/abc?action=edit')
  })
})

describe('case name URLs', () => {
  const records: Array<[string, { name: string | null, aliases: string[] }]> = [
    ['abc', { name: 'T-perm', aliases: ['Tperm', 'T perm'] }],
    ['def', { name: 'OLL 27', aliases: ['Sune'] }],
    ['ghi', { name: null, aliases: [] }]
  ]
  it('puts a named case at its name and an unnamed one at its id', () => {
    expect(casePath(P, 'PLL', 'abc', '', 'T-perm')).toBe('/puzzle/3x3x3/set/PLL/T-perm')
    expect(casePath(P, 'OLL', 'def', '', 'OLL 27')).toBe('/puzzle/3x3x3/set/OLL/OLL_27')
    expect(casePath(P, 'OLL', 'def', 'action=history', 'OLL 27')).toBe('/puzzle/3x3x3/set/OLL/OLL_27?action=history')
    expect(casePath(P, 'OLL', 'def', 'diff=3', "Sune's 100%")).toBe("/puzzle/3x3x3/set/OLL/Sune's_100%25?diff=3")
    expect(casePath(P, 'PLL', 'ghi', '', null)).toBe('/puzzle/3x3x3/set/PLL/ghi')
    expect(casePath(P, 'PLL', 'ghi', 'action=edit', undefined)).toBe('/puzzle/3x3x3/set/PLL/ghi?action=edit')
  })
  it('serves ids, names and aliases in place, and redirects other spellings and old names', () => {
    expect(methodRoute({ kind: 'current', method: { name: 'OLL 27' } }, 'OLL_27')).toEqual({ action: 'serve' })
    expect(methodRoute({ kind: 'current', method: { name: 'OLL 27' } }, 'oll_27')).toEqual({ action: 'redirect', status: 301 })
    expect(methodRoute({ kind: 'alias', method: { name: 'OLL 27' } }, 'sune')).toEqual({ action: 'serve' })
    expect(methodRoute({ kind: 'renamed', method: { name: 'OLL 27' } }, 'Old')).toEqual({ action: 'redirect', status: 302 })
  })
  it('keeps names unique within a set with an underscore counting as a space', () => {
    expect(nameClash({ name: 'T_perm', aliases: [] }, records, caseKey)).toEqual({ name: 'T_perm', caseId: 'abc' })
    expect(nameClash({ name: 'T_perm', aliases: [] }, records)).toBeUndefined()
    expect(parseCaseAliases('A B\nA_B\nN_x\nC', 'N x')).toEqual(['A B', 'C'])
  })
  it('refuses a name or alias that is another case\'s id, in any capitalization, but not the case\'s own', () => {
    const ids = ['7vvq4v7q', 'AbC12345']
    expect(caseNameProblem({ name: '7vvq4v7q', aliases: [] }, ids)).toEqual({ kind: 'idTaken', name: '7vvq4v7q', caseId: '7vvq4v7q' })
    expect(caseNameProblem({ name: 'OLL 27', aliases: ['7VVQ4V7Q'] }, ids)).toEqual({ kind: 'idTaken', name: '7VVQ4V7Q', caseId: '7vvq4v7q' })
    expect(caseNameProblem({ name: 'abc12345', aliases: [] }, ids)).toEqual({ kind: 'idTaken', name: 'abc12345', caseId: 'AbC12345' })
    expect(caseNameProblem({ name: '7vvq4v7q', aliases: [] }, ['AbC12345'])).toBeUndefined() // its own id isn't passed
    expect(caseNameProblem({ name: 'OLL 27', aliases: ['Sune'] }, ids)).toBeUndefined()
  })
  it('refuses names whose lookup key is empty', () => {
    for (const bad of ['_', '___', '_ _']) {
      expect(caseNameProblem({ name: bad, aliases: [] })).toEqual({ kind: 'badPath', name: bad })
      expect(caseNameProblem({ name: 'N', aliases: [bad] })).toEqual({ kind: 'badPath', name: bad })
    }
    expect(caseNameProblem({ name: '_a', aliases: [] })).toBeUndefined()
  })
  it('decodes a path segment exactly once', () => {
    expect(decodeSegment('%37vvq4v7q')).toBe('7vvq4v7q')
    expect(decodeSegment('%6Fll')).toBe('oll')
    expect(decodeSegment('A%2541')).toBe('A%41')
    expect(decodeSegment('%E0%A4%A')).toBeUndefined()
  })
  it('posts restores to the id URL with the history view, so a refused one keeps it', () => {
    expect(casePath(P, 'OLL', 'abc', 'action=history')).toBe('/puzzle/3x3x3/set/OLL/abc?action=history')
  })
  it('refuses case names that can\'t be addresses', () => {
    for (const bad of ['a/b', '.', '..']) {
      expect(caseNameProblem({ name: 'N', aliases: [bad] })).toEqual({ kind: 'badPath', name: bad })
      expect(caseNameProblem({ name: bad, aliases: [] })).toEqual({ kind: 'badPath', name: bad })
    }
    expect(caseNameProblem({ name: 'T-perm', aliases: ['F2L.', '.5'] })).toBeUndefined()
    expect(caseNameProblem({ name: null, aliases: ['A'] })).toEqual({ kind: 'aliasesWithoutName' })
  })
})

describe('case addresses', () => {
  type Names = { name: string | null, aliases: string[] }
  const set = ['OLL', 'Orientation of the Last Layer']
  const n = (name: string | null, aliases: string[] = []): Names => ({ name, aliases })
  const s = groupOnPath('s-id', n('OCLL S', ['Sune']), ['OCLL'])

  it('cuts one of the names from the front, with or without a separator', () => {
    for (const name of ['OLL A', 'OLL_A', 'OLLA', 'oll  A', '  Oll   A ']) expect(stripPrefix(name, set), name).toBe('A')
    expect(stripPrefix('OLL 1', set)).toBe('1')
    expect(stripPrefix('OLL1', set)).toBe('1')
    expect(stripPrefix('OLL__Big Fish', set)).toBe('Big Fish')
    expect(stripPrefix('Orientation_of the LAST layer 1', set)).toBe('1')
    expect(stripPrefix('OLL-1', set)).toBe('-1') // only spaces and underscores are separators
    expect(stripPrefix('Permute 1', ['permute'])).toBe('1')
  })
  it('cuts nothing from a name that is only the prefix, one that lacks it, or when there is no name to cut', () => {
    for (const name of ['OLL', 'PLL 1', '1 OLL', 'OLL .', 'OLL ..', 'OLL _', 'OL']) expect(stripPrefix(name, set), name).toBeUndefined() // a rest of only dots is no path
    expect(stripPrefix('OLL 1', [])).toBeUndefined() // a set with no name or alias: its id doesn't count
    expect(stripPrefix('OLL 1', ['', '  '])).toBeUndefined()
  })
  it('lets the longest matching prefix win, and a rest that can\'t be routed give way to a shorter prefix', () => {
    expect(stripPrefix('Last layer 4', ['Last', 'Last layer'])).toBe('4')
    expect(stripPrefix('Last layer 4', ['Last'])).toBe('layer 4')
    // A name that is a whole prefix is only the prefix, even though a shorter one would cut it.
    expect(stripPrefix('Last Layer', ['Last', 'Last Layer'])).toBeUndefined()
    expect(stripPrefix('last_layer', ['Last', 'Last Layer'])).toBeUndefined()
    expect(stripPrefix('Sune', ['S', 'Sune'])).toBeUndefined()
    expect(stripPrefix('Snake', ['S'])).toBe('nake') // a word that starts with a prefix is cut (#75)
    expect(stripPrefix('OLL ..', ['OLL'])).toBeUndefined()
    expect(stripPrefix('OLL ..', ['OLL', 'OL'])).toBe('L ..')
    expect(stripPrefix('OLL x.html', ['OLL'])).toBe('x.html')
  })
  it('cuts the set\'s names, then each group\'s on the path, a level at a time', () => {
    expect(addressName('ZBLL S23', ['ZBLL'], [s])).toBe('23')
    expect(addressName('ZBLL S23', ['ZBLL'], [])).toBe('S23')
    expect(addressName('S23', ['ZBLL'], [s])).toBe('23')
    expect(addressName('ZBLL Sune 23', ['ZBLL'], [s])).toBe('23') // the longest of the group's names
    expect(addressName('ZBLL OCLL S 23', ['ZBLL'], [s])).toBe('23')
    expect(addressName('ZBLL Sune', ['ZBLL'], [s])).toBe('Sune') // all of a group's name is only the prefix
    expect(addressName('ZBLL S', ['ZBLL'], [s])).toBe('S') // only the prefix: a case named S in group S is at S/S
    expect(addressName('ZBLL 23', ['ZBLL'], [s])).toBe('23')
    expect(addressName('ZBLL T23', ['ZBLL'], [s])).toBe('T23')
  })
  it('gives a case an address for its name and one for each alias, its canonical one first', () => {
    const c = { caseId: 'abc', name: 'OLL 1', aliases: ['Sune', 'Orientation of the Last Layer 1', 'oll_sune'], groups: [] }
    expect(caseAddresses(c, set)).toEqual([
      { caseId: 'abc', key: '1', spelling: '1', canonical: true },
      { caseId: 'abc', key: 'sune', spelling: 'Sune', canonical: false }
    ])
    expect(caseAddresses({ ...c, name: null, aliases: [] }, set)).toEqual([])
    expect(caseAddresses({ caseId: 'x', name: 'OLL Big Fish', aliases: [], groups: [] }, set)).toEqual([{ caseId: 'x', key: 'big fish', spelling: 'Big Fish', canonical: true }])
  })
  it('puts the groups\' segments in front, and compares the whole as a path', () => {
    const c = { caseId: 'abc', name: 'ZBLL S23', aliases: ['Sune 24'], groups: [s] }
    expect(caseAddresses(c, ['ZBLL'])).toEqual([
      { caseId: 'abc', key: 's/23', spelling: 'S/23', canonical: true },
      { caseId: 'abc', key: 's/24', spelling: 'S/24', canonical: false }
    ])
    expect(casePath(P, 'ZBLL', 'abc', '', 'S/23')).toBe('/puzzle/3x3x3/set/ZBLL/S/23')
    expect(casePath(P, 'ZBLL', 'abc', '', 'Big Fish/a b')).toBe('/puzzle/3x3x3/set/ZBLL/Big_Fish/a_b')
  })
  it('spells a group by its grouping case\'s canonical address, or its id, and the skip group by "skip"', () => {
    expect(s).toEqual({ segment: 'S', names: ['OCLL S', 'S', 'Sune'] })
    expect(groupOnPath('x', n(null), ['OCLL'])).toEqual({ segment: 'x', names: [] })
    expect(groupOnPath('x', undefined, ['OCLL'])).toEqual({ segment: 'x', names: [] })
    expect(groupOnPath('x', n('OCLL Skip'), ['OCLL']).segment).toBe('x') // would be taken for the skip group
    expect(SKIP_GROUP).toEqual({ segment: 'skip', names: [] })
  })
  it('puts a case at its canonical address, else its id', () => {
    expect(casePath(P, 'OLL', 'abc', '', '1')).toBe('/puzzle/3x3x3/set/OLL/1')
    expect(casePath(P, 'OLL', 'abc', 'action=edit', undefined)).toBe('/puzzle/3x3x3/set/OLL/abc?action=edit')
    expect(casePath(P, 'OLL', 'abc', '', null)).toBe('/puzzle/3x3x3/set/OLL/abc')
  })

  const row = (caseId: string, key: string, current = true, canonical = current): StoredAddress => ({ caseId, key, spelling: key, current, canonical })
  const stored = (...rows: StoredAddress[]): Map<string, StoredAddress> => new Map(rows.map((r) => [r.key, r]))
  const want = (caseId: string, key: string, canonical = true): Address => ({ caseId, key, spelling: key, canonical })

  it('finds an address that is another case\'s, or another case\'s id', () => {
    const held = stored(row('a', 'x'))
    expect(addressClashes([want('a', 'x'), want('b', 'x')], held)).toEqual([{ kind: 'taken', address: 'x', caseId: 'b', otherId: 'a' }])
    expect(addressClashes([want('a', 'x'), want('b', 'x')], new Map())).toHaveLength(1)
    expect(addressClashes([want('b', 'xyz')], held, ['a', 'XYZ'])).toEqual([{ kind: 'id', address: 'xyz', caseId: 'b', otherId: 'XYZ' }])
    expect(addressClashes([want('a', 'a')], held, ['a'])).toEqual([]) // its own id
    expect(addressClashes([want('b', 's/xyz')], held, ['xyz'])).toEqual([{ kind: 'id', address: 's/xyz', caseId: 'b', otherId: 'xyz' }]) // below its groups too, where its case is
    expect(addressClashes([want('xyz', 's/xyz')], held, ['xyz'])).toEqual([]) // its own
    expect(addressClashes([want('a', 'x'), want('a', 'x', false)], held)).toEqual([])
  })
  it('counts only claims the table doesn\'t already hold, so a case\'s own addresses clash with nothing', () => {
    // b and c both want y, but b already has it: c's claim is the new one.
    expect(addressClashes([want('b', 'y'), want('c', 'y')], stored(row('b', 'y')))).toEqual([{ kind: 'taken', address: 'y', caseId: 'c', otherId: 'b' }])
    // The table holds one row per key, so a case that doesn't hold an address wants it anew.
    expect(addressClashes([want('a', 'x'), want('b', 'x')], stored(row('a', 'x'), row('b', 'z')))).toHaveLength(1)
    expect(addressClashes([want('a', 'x'), want('b', 'x')], stored(row('a', 'x'), row('b', 'x', false)))).toHaveLength(1)
    // An address the case already holds is no new claim, even where it ends in an id.
    expect(addressClashes([want('b', 'id1')], stored(row('b', 'id1')), ['id1'])).toEqual([])
  })
  it('makes an address nobody claims former, and lets another case take a former one over', () => {
    const table = stored(row('a', '1'), row('a', 'sune', true, false), row('b', 'old', false))
    const changes = addressChanges(table, [want('a', 'sune'), want('b', 'old')])
    expect(changes.release).toEqual(['1'])
    expect(changes.claim.map((c) => c.key).sort()).toEqual(['old', 'sune'])
    applyChanges(table, changes)
    expect(table.get('1')).toMatchObject({ caseId: 'a', current: false, canonical: false })
    expect(table.get('sune')).toMatchObject({ caseId: 'a', current: true, canonical: true })
    expect(table.get('old')).toMatchObject({ caseId: 'b', current: true })
    // A current claim beats a former one.
    applyChanges(table, addressChanges(table, [want('c', '1')]))
    expect(table.get('1')).toMatchObject({ caseId: 'c', current: true })
    expect(table.get('sune')).toMatchObject({ caseId: 'a', current: false })
  })
  it('changes nothing for addresses that stay as they are', () => {
    const table = stored(row('a', '1'), row('a', 'sune', true, false))
    expect(addressChanges(table, [want('a', '1'), want('a', 'sune', false)])).toEqual({ claim: [], release: [] })
  })
  it('judges whether a name\'s URL can be routed by what the router is given', () => {
    for (const name of ['.', '..', '...', `%${'25'.repeat(15)}41`]) expect(routable(name), name).toBe(false)
    for (const name of ['.html', '.html.html', '%2Ehtml', '.%68tml', '%252Ehtml', 'x.html', 'index.html', '.HTML', 'OLL .html', 'OLL %2Ehtml', '%', '100%', '%zz', '%2e']) expect(routable(name), name).toBe(true)
    expect(stripPrefix('OLL %2Ehtml', set)).toBe('%2Ehtml')
    expect(stripPrefix('OLL .html', set)).toBe('.html')
    expect(caseNameProblem(n('.html.html.html'))).toBeUndefined()
    expect(caseNameProblem(n('%2Ehtml'))).toBeUndefined()
    expect(caseNameProblem(n('..'))).toEqual({ kind: 'badPath', name: '..' })
  })
})

describe('set names', () => {
  // The names each set goes by, as `setNameRecords` gives them: its community name and aliases, and the name it was built with.
  const sets: Array<[string, { name: string | null, aliases: string[] }]> = [
    ['PLL', { name: 'Permute the last layer', aliases: ['Last layer perms', 'PLL'] }],
    ['CPLL', { name: null, aliases: ['CPLL'] }],
    ['OLL', { name: null, aliases: ['OLL'] }]
  ]
  const mine = (name: string | null, aliases: string[] = []): { name: string | null, aliases: string[] } => ({ name, aliases })
  it('shows a set by its name, or the name it was built with when it has none', () => {
    expect(setLabel(SET_ID.PLL, 'Permute the last layer')).toBe('Permute the last layer')
    expect(setLabel(SET_ID.CPLL, undefined)).toBe('CPLL')
    expect(setLabel(SET_ID.CPLL, null)).toBe('CPLL')
  })
  it('keeps names unique across sets, the names sets were built with included', () => {
    expect(setNameClash(mine('permute THE last layer'), 'OLL', sets)).toEqual({ name: 'permute THE last layer', setId: 'PLL' })
    expect(setNameClash(mine('pll'), 'OLL', sets)?.setId).toBe('PLL')
    expect(setNameClash(mine('cpll'), 'OLL', sets)?.setId).toBe('CPLL')
    expect(setNameClash(mine('Permute the last layer'), 'PLL', sets)).toBeUndefined()
    expect(setNameClash(mine('OLL'), 'OLL', sets)).toBeUndefined()
    expect(setNameClash(mine('Orient the last layer'), 'OLL', sets)).toBeUndefined()
    expect(setNameClash(mine(null), 'OLL', sets)).toBeUndefined()
  })
  it('keeps aliases unique across set names and aliases', () => {
    expect(setNameClash(mine('Orient', ['permute the LAST layer']), 'OLL', sets)).toEqual({ name: 'permute the LAST layer', setId: 'PLL' })
    expect(setNameClash(mine('Orient', ['last  layer PERMS']), 'OLL', sets)).toEqual({ name: 'last  layer PERMS', setId: 'PLL' })
    expect(setNameClash(mine('Orient', ['cpll']), 'OLL', sets)).toEqual({ name: 'cpll', setId: 'CPLL' })
    expect(setNameClash(mine('Orient', ['  cPLL  ']), 'OLL', sets)).toEqual({ name: '  cPLL  ', setId: 'CPLL' })
    expect(setNameClash(mine('Orient the last layer', ['OLL']), 'OLL', sets)).toBeUndefined()
    expect(setNameClash(mine('Last layer perms'), 'OLL', sets)?.setId).toBe('PLL')
    expect(setNameClash(mine('Orient', ['Last layer orientation']), 'OLL', sets)).toBeUndefined()
    expect(setNameClash(mine('Permute the last layer', ['Last layer perms']), 'PLL', sets)).toBeUndefined()
  })
  it('finds a set by its name or alias, an underscore counting as a space', () => {
    expect(setIdForName('Permute_the_last_layer', sets)).toBe('PLL')
    expect(setIdForName('permute THE last  layer', sets)).toBe('PLL')
    expect(setIdForName('Last_layer_perms', sets)).toBe('PLL')
    expect(setIdForName('cpll', sets)).toBe('CPLL')
    expect(setIdForName('pll', sets)).toBe('PLL') // still an address after a rename
    expect(setIdForName('Orient_the_last_layer', sets)).toBeUndefined()
    expect(setIdForName('', sets)).toBeUndefined()
  })
  it('counts an underscore as a space in set names, so two sets never share a URL', () => {
    expect(setNameClash(mine('A_B'), 'OLL', [['PLL', mine('X', ['A B'])]])).toEqual({ name: 'A_B', setId: 'PLL' })
    expect(setNameClash(mine('X', ['a  b']), 'OLL', [['PLL', mine('A_B')]])).toEqual({ name: 'a  b', setId: 'PLL' })
    expect(parseSetAliases('A B\nA_B\na_b\nN_x\nC', 'N x')).toEqual(['A B', 'C'])
  })
  it('refuses set names that can\'t be addresses, but not case names', () => {
    for (const bad of ['a/b', '/', '.', '..', '...']) {
      expect(setNameProblem(mine('N', [bad]))).toEqual({ kind: 'badPath', name: bad })
      expect(setNameProblem(mine(bad))).toEqual({ kind: 'badPath', name: bad })
    }
    for (const ok of ['.5', 'a.b', 'F2L.']) expect(setNameProblem(mine('N', [ok]))).toBeUndefined()
    expect(setNameProblem({ name: null, aliases: ['A'] })).toEqual({ kind: 'aliasesWithoutName' })
    expect(nameProblem({ name: 'a/b', aliases: ['..'] })).toBeUndefined()
  })
  it('reads the name in a set URL from the raw segment, decoding once', () => {
    expect(methodNameFromSlug('A+B')).toBe('A+B')
    expect(methodNameFromSlug('A%2BB')).toBe('A+B')
    expect(methodNameFromSlug('A%252BB')).toBe('A%2BB')
    expect(methodNameFromSlug('A%3FB%23C')).toBe('A?B#C')
    expect(methodNameFromSlug('A_B%20C')).toBe('A B C')
    expect(methodNameFromSlug('%E0%A4%A')).toBeUndefined()
    const sets: Array<[string, { name: string | null, aliases: string[] }]> = [['PLL', mine('P', ['A+B'])], ['OLL', mine('O', ['A%2BB'])]]
    expect(setIdForName(methodNameFromSlug('A+B') ?? '', sets)).toBe('PLL')
    expect(setIdForName(methodNameFromSlug('A%2BB') ?? '', sets)).toBe('PLL')
    expect(setIdForName(methodNameFromSlug('A%252BB') ?? '', sets)).toBe('OLL')
  })
  it('parses aliases like a case\'s and limits them', () => {
    expect(parseAliases('A\n a \n\nName\nB  b\n', 'Name')).toEqual(['A', 'B b'])
    expect(nameProblem({ name: null, aliases: ['A'] })).toEqual({ kind: 'aliasesWithoutName' })
    expect(nameProblem({ name: 'N', aliases: Array.from({ length: 31 }, (_, i) => `a${i}`) })).toEqual({ kind: 'tooManyAliases' })
    expect(nameProblem({ name: 'N', aliases: ['x'.repeat(61)] })).toEqual({ kind: 'tooLong', name: 'x'.repeat(61) })
    expect(nameProblem({ name: 'N', aliases: ['x'.repeat(60)] })).toBeUndefined()
  })
  it('compares whole records', () => {
    const r = { name: 'A', aliases: ['B'], body: 'x' }
    expect(sameSetRecord(r, { ...r })).toBe(true)
    expect(sameSetRecord(r, { ...r, name: null })).toBe(false)
    expect(sameSetRecord(r, { ...r, aliases: [] })).toBe(false)
    expect(sameSetRecord(r, { ...r, aliases: ['C'] })).toBe(false)
    expect(sameSetRecord({ ...r, aliases: ['B', 'C'] }, { ...r, aliases: ['C', 'B'] })).toBe(false)
    expect(sameSetRecord(r, { ...r, body: 'y' })).toBe(false)
  })
  it('names set pages by path, with views as a query', () => {
    expect(setPath(P, 'PLL')).toBe('/puzzle/3x3x3/set/PLL')
    expect(setPath(P, 'PLL', 'action=history')).toBe('/puzzle/3x3x3/set/PLL?action=history')
    expect(setPath(P, 'Permute the last layer')).toBe('/puzzle/3x3x3/set/Permute_the_last_layer')
  })
})

describe('method names', () => {
  it('puts a method page at its name, spaces as underscores', () => {
    expect(methodPath(P, 'CFOP')).toBe('/puzzle/3x3x3/method/CFOP')
    expect(methodPath(P, 'Petrus method', 'action=edit')).toBe('/puzzle/3x3x3/method/Petrus_method?action=edit')
    expect(methodPath(P, '100% Roux')).toBe('/puzzle/3x3x3/method/100%25_Roux')
    expect(methodNameFromSlug('Petrus_method')).toBe('Petrus method')
    expect(methodNameFromSlug('100%25_Roux')).toBe('100% Roux')
    expect(methodNameFromSlug('%E0%A4%A')).toBeUndefined()
  })
  it('redirects other spellings to the canonical one', () => {
    expect(isCanonicalSlug('Petrus_method', 'Petrus method')).toBe(true)
    expect(isCanonicalSlug('Petrus%5Fmethod', 'Petrus method')).toBe(true)
    expect(isCanonicalSlug('petrus_method', 'Petrus method')).toBe(false)
    expect(isCanonicalSlug('Petrus%20method', 'Petrus method')).toBe(false)
    expect(isCanonicalSlug('%E0%A4%A', 'Petrus method')).toBe(false)
  })
  it('serves a method\'s name and aliases in place, and redirects the rest', () => {
    const method = { name: 'Petrus method' }
    expect(methodRoute({ kind: 'current', method }, 'Petrus_method')).toEqual({ action: 'serve' })
    expect(methodRoute({ kind: 'current', method }, 'Petrus%5Fmethod')).toEqual({ action: 'serve' })
    // Another spelling of the name is the same name: a permanent redirect.
    expect(methodRoute({ kind: 'current', method }, 'petrus_method')).toEqual({ action: 'redirect', status: 301 })
    expect(methodRoute({ kind: 'current', method }, 'Petrus%20method')).toEqual({ action: 'redirect', status: 301 })
    expect(methodRoute({ kind: 'current', method }, 'Petrus_method_')).toEqual({ action: 'redirect', status: 301 })
    // An alias loads the page whatever its spelling, since there's no canonical spelling of it to hold to.
    expect(methodRoute({ kind: 'alias', method }, 'Petrus')).toEqual({ action: 'serve' })
    expect(methodRoute({ kind: 'alias', method }, 'petrus')).toEqual({ action: 'serve' })
    expect(methodRoute({ kind: 'alias', method }, 'Petrus%20the%20method')).toEqual({ action: 'serve' })
    // A name or alias the method no longer has may be taken by another method: a temporary redirect.
    expect(methodRoute({ kind: 'renamed', method }, 'Old_name')).toEqual({ action: 'redirect', status: 302 })
  })
  it('keeps names and aliases unique across methods, case, spaces and underscores aside', () => {
    expect(methodKey('ZB  method')).toBe(methodKey('zb_Method'))
    const methods: Array<[number, { name: string, aliases: string[] }]> = [[1, { name: 'CFOP', aliases: ['Fridrich'] }], [2, { name: 'Roux', aliases: [] }]]
    expect(methodNameClash({ name: 'cfop', aliases: [] }, 2, methods)).toEqual({ name: 'cfop', id: 1 })
    expect(methodNameClash({ name: 'Roux', aliases: ['fridrich'] }, 2, methods)).toEqual({ name: 'fridrich', id: 1 })
    expect(methodNameClash({ name: 'Fridrich method', aliases: ['Fridrich'] }, 1, methods)).toBeUndefined()
    expect(methodNameClash({ name: 'ZZ', aliases: ['Zbigniew'] }, undefined, methods)).toBeUndefined()
  })
  it('reads aliases one per line, dropping repeats of the name', () => {
    expect(parseMethodAliases('Fridrich\n\n  CFOP \nfridrich\nFridrich_method\nFridrich method', 'CFOP')).toEqual(['Fridrich', 'Fridrich_method'])
    expect(allMethodNames({ name: 'CFOP', aliases: ['Fridrich'] })).toEqual(['CFOP', 'Fridrich'])
  })
  it('needs names that work as paths', () => {
    const named = (name: string, aliases: string[] = []): { name: string, aliases: string[] } => ({ name, aliases })
    expect(methodNameProblem(named(''))).toEqual({ kind: 'missing' })
    expect(methodNameProblem(named('x'.repeat(61)))).toEqual({ kind: 'tooLong', name: 'x'.repeat(61) })
    expect(methodNameProblem(named('CFOP/Fridrich'))).toEqual({ kind: 'badPath', name: 'CFOP/Fridrich' })
    expect(methodNameProblem(named('CFOP', ['..']))).toEqual({ kind: 'badPath', name: '..' })
    expect(methodNameProblem(named('CFOP', Array.from({ length: 31 }, (_, i) => `a${i}`)))).toEqual({ kind: 'tooManyAliases' })
    expect(methodNameProblem(named('Roux', ['Roux method']))).toBeUndefined()
  })
  it('keeps known sets once each, in order, and compares whole records', () => {
    expect(parseSetIds(['OLL', 'PLL', 'Nope', 'OLL', 'F2L'], new Set(['F2L', 'OLL', 'PLL']))).toEqual(['OLL', 'PLL', 'F2L'])
    const r = { puzzleId: 1, name: 'CFOP', aliases: ['Fridrich'], setIds: ['F2L', 'OLL', 'PLL'], body: '' }
    expect(sameMethodRecord(r, { ...r, setIds: ['F2L', 'OLL', 'PLL'] })).toBe(true)
    expect(sameMethodRecord(r, { ...r, setIds: ['F2L', 'PLL', 'OLL'] })).toBe(false)
    expect(sameMethodRecord(r, { ...r, aliases: [] })).toBe(false)
  })
})

describe('methods using a set', () => {
  const methods = [
    { name: 'Roux', setIds: ['CMLL', 'LSE'] },
    { name: 'Petrus', setIds: ['PLL'] },
    { name: 'ZB', setIds: ['ZBLL'] },
    { name: 'CFOP', setIds: ['F2L', 'OLL', 'PLL'] }
  ]
  it('lists the methods whose sets include it, sorted by name', () => {
    expect(methodsUsingSet(methods, 'PLL').map((m) => m.name)).toEqual(['CFOP', 'Petrus'])
    expect(methodsUsingSet(methods, 'LSE').map((m) => m.name)).toEqual(['Roux'])
  })
  it('is empty for a set no method uses', () => {
    expect(methodsUsingSet(methods, 'COLL')).toEqual([])
    expect(methodsUsingSet([], 'PLL')).toEqual([])
  })
})

describe('method diffs', () => {
  const before = { puzzleId: 1, name: 'CFOP', aliases: [], setIds: [SET_ID.F2L, SET_ID.OLL], body: '' }
  it('show a method\'s sets by name, not by id', () => {
    const after = { ...before, setIds: [SET_ID.F2L, SET_ID.PLL] }
    const [field] = methodDiffFields(before, after, new Map([[SET_ID.PLL, 'Permutation']]))
    expect(field).toMatchObject({ before: 'F2L\nOLL', after: 'F2L\nPermutation' })
    expect(JSON.stringify(field)).not.toContain(SET_ID.OLL)
    expect(methodDiffFields(undefined, after, new Map()).find((f) => f.label === 'Alg sets')?.after).toBe('F2L\nPLL')
    // The puzzle is shown by name.
    const moved = methodDiffFields(before, { ...before, puzzleId: 2 }, new Map(), new Map([[1, '3×3×3'], [2, '4×4×4']]))
    expect(moved).toEqual([{ label: 'Puzzle', before: '3×3×3', after: '4×4×4' }])
    expect(methodDiffFields(before, { ...before }, new Map())).toEqual([])
  })
})
