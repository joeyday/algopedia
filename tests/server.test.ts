import { describe, expect, it } from 'vitest'
import { clientIp, hashIp, networkPrefix } from '../src/lib/server/ip'
import { disallowedLinks, isAllowedLink, renderMarkdown } from '../src/lib/server/markdown'
import { algPath, algSlug, casePath, setPath, slugToInput } from '../src/lib/alg-url'
import { parseSetAliases, sameSetRecord, setIdForName, setLabel, setNameClash, setNameProblem } from '../src/lib/set-names'
import {
  allMethodNames, isCanonicalSlug, methodKey, methodNameClash, methodNameFromSlug, methodNameProblem, methodPath, methodRoute, methodsUsingSet, parseMethodAliases, parseSetIds, sameMethodRecord
} from '../src/lib/method-names'
import {
  caseKey, caseNameProblem, caseRoute, caseUrlNames, decodeSegment, findCaseByName, parseCaseAliases, pastClaims, routable, setShortFormClash,
  shortFormClash, shortForms
} from '../src/lib/case-urls'
import { cleanName, EMPTY_CASE_RECORD, nameClash, nameKey, nameProblem, parseAliases, sameRecord } from '../src/lib/case-names'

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
    expect(casePath('PLL', 'abc', 'action=edit')).toBe('/set/PLL/abc?action=edit')
  })
})

describe('case name URLs', () => {
  const records: Array<[string, { name: string | null, aliases: string[] }]> = [
    ['abc', { name: 'T-perm', aliases: ['Tperm', 'T perm'] }],
    ['def', { name: 'OLL 27', aliases: ['Sune'] }],
    ['ghi', { name: null, aliases: [] }]
  ]
  const past = [{ caseId: 'abc', name: 'Old T' }, { caseId: 'def', name: 'Tperm' }]
  it('puts a named case at its name and an unnamed one at its id', () => {
    expect(casePath('PLL', 'abc', '', 'T-perm')).toBe('/set/PLL/T-perm')
    expect(casePath('OLL', 'def', '', 'OLL 27')).toBe('/set/OLL/OLL_27')
    expect(casePath('OLL', 'def', 'action=history', 'OLL 27')).toBe('/set/OLL/OLL_27?action=history')
    expect(casePath('OLL', 'def', 'diff=3', "Sune's 100%")).toBe("/set/OLL/Sune's_100%25?diff=3")
    expect(casePath('PLL', 'ghi', '', null)).toBe('/set/PLL/ghi')
    expect(casePath('PLL', 'ghi', 'action=edit', undefined)).toBe('/set/PLL/ghi?action=edit')
  })
  it('finds a case by name or alias, an underscore counting as a space', () => {
    expect(findCaseByName('T-perm', records, past)).toEqual({ kind: 'current', caseId: 'abc' })
    expect(findCaseByName('t-PERM', records, past)).toEqual({ kind: 'current', caseId: 'abc' })
    expect(findCaseByName('oll_27', records, past)).toEqual({ kind: 'current', caseId: 'def' })
    expect(findCaseByName('sune', records, past)).toEqual({ kind: 'alias', caseId: 'def', via: 'Sune' })
    expect(findCaseByName('T_perm', records, past)).toEqual({ kind: 'alias', caseId: 'abc', via: 'T perm' })
  })
  it('sends a name or alias a case no longer has to the case that most recently had it, unless another case has it now', () => {
    expect(findCaseByName('Old_T', records, past)).toEqual({ kind: 'renamed', caseId: 'abc', via: 'Old T' })
    expect(findCaseByName('Tperm', records, past)).toEqual({ kind: 'alias', caseId: 'abc', via: 'Tperm' })
    expect(findCaseByName('Nope', records, past)).toBeUndefined()
    expect(findCaseByName('ghi', records, past)).toBeUndefined()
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
    expect(casePath('OLL', 'abc', 'action=history')).toBe('/set/OLL/abc?action=history')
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

describe('case short forms', () => {
  type Names = { name: string | null, aliases: string[] }
  const set = ['OLL', 'Orientation of the Last Layer']
  const n = (name: string | null, aliases: string[] = []): Names => ({ name, aliases })
  const records: Array<[string, Names]> = [
    ['abc', n('OLL 1')],
    ['def', n('Sune', ['OLL 27', 'Orientation of the Last Layer 27b'])],
    ['ghi', n('T-perm', ['OLL', 'OLL1', 'OLL-1'])],
    ['jkl', n(null)]
  ]
  const find = (name: string): ReturnType<typeof findCaseByName> => findCaseByName(name, records, [], set)

  it('drops one of the set\'s names and a space, compared as case names are', () => {
    expect(shortForms('OLL 1', set)).toEqual(['1'])
    expect(shortForms('oll_1', set)).toEqual(['1'])
    expect(shortForms('  Oll   Big Fish ', set)).toEqual(['Big Fish'])
    expect(shortForms('Orientation_of the LAST layer 1', set)).toEqual(['1'])
    expect(shortForms('OLL__1', set)).toEqual(['1'])
    expect(shortForms('Permute 1', ['permute'])).toEqual(['1'])
  })
  it('has none for a name without the prefix and a space, or with nothing usable after it', () => {
    for (const name of ['OLL', 'OLL1', 'OLL-1', 'OLLCP 1', 'PLL 1', '1 OLL', 'OLL .', 'OLL ..', 'OLL _']) expect(shortForms(name, set), name).toEqual([])
    expect(shortForms('OLL 1', [])).toEqual([]) // a set with no name or alias: its id doesn't count
  })
  it('puts the longest matching prefix first', () => {
    expect(shortForms('Last layer 4', ['Last', 'Last layer'])).toEqual(['4', 'layer 4'])
  })
  it('puts a case at its canonical name\'s short form, else its name, and leaves unnamed ones out', () => {
    const urls = caseUrlNames(records, set)
    expect(urls.get('abc')).toBe('1')
    expect(urls.get('def')).toBe('Sune') // only the aliases have short forms
    expect(urls.get('ghi')).toBe('T-perm')
    expect(urls.has('jkl')).toBe(false)
    expect(casePath('OLL', 'abc', '', urls.get('abc'))).toBe('/set/OLL/1')
    expect(casePath('OLL', 'jkl', 'action=edit', urls.get('jkl'))).toBe('/set/OLL/jkl?action=edit')
    expect(casePath('OLL', 'x', '', caseUrlNames([['x', n('OLL Big Fish')]], set).get('x'))).toBe('/set/OLL/Big_Fish')
  })
  it('passes over a short form that would open another case', () => {
    expect(caseUrlNames([['a', n('OLL 1')], ['b', n('1')]], set)).toEqual(new Map([['a', 'OLL 1'], ['b', '1']]))
    expect(caseUrlNames([['a', n('OLL 1')], ['b', n('Two', ['1'])]], set).get('a')).toBe('OLL 1')
    expect(caseUrlNames([['a', n('OLL Xyz')]], set, ['a', 'xyz']).get('a')).toBe('OLL Xyz')
    expect(caseUrlNames([['a', n('OLL a')]], set, ['a']).get('a')).toBe('a') // its own id
    // Two cases sharing a short form, which only old data can: one gets it, the other keeps its name.
    expect(caseUrlNames([['a', n('OLL 1')], ['b', n('Orientation of the Last Layer 1')]], set))
      .toEqual(new Map([['a', '1'], ['b', 'Orientation of the Last Layer 1']]))
    // A name's short form beats an alias's.
    expect(caseUrlNames([['a', n('Z', ['OLL 1'])], ['b', n('Orientation of the Last Layer 1')]], set).get('b')).toBe('1')
  })
  it('finds a case by its full name, alias or any short form, an underscore counting as a space', () => {
    expect(find('1')).toEqual({ kind: 'short', caseId: 'abc', via: 'OLL 1' })
    expect(find('oll_1')).toEqual({ kind: 'current', caseId: 'abc' })
    expect(find('27')).toEqual({ kind: 'short', caseId: 'def', via: 'OLL 27' })
    expect(find('27B')).toEqual({ kind: 'short', caseId: 'def', via: 'Orientation of the Last Layer 27b' })
    expect(find('OLL 27')).toEqual({ kind: 'alias', caseId: 'def', via: 'OLL 27' })
    expect(find('2')).toBeUndefined()
    expect(findCaseByName('1', records)).toBeUndefined()
  })
  it('lets a full name or alias beat another case\'s short form', () => {
    const clash: Array<[string, Names]> = [['a', n('OLL 1', ['OLL 2'])], ['b', n('1')], ['c', n('Three', ['2'])]]
    expect(findCaseByName('1', clash, [], set)).toEqual({ kind: 'current', caseId: 'b' })
    expect(findCaseByName('2', clash, [], set)).toEqual({ kind: 'alias', caseId: 'c', via: '2' })
  })
  it('redirects a former name or short form to the first past claim on it, unless a case has it now', () => {
    const past = [
      { caseId: 'abc', name: '8', short: true }, { caseId: 'ghi', name: '9' }, { caseId: 'abc', name: '9', short: true },
      { caseId: 'def', name: '8' }, { caseId: 'def', name: '1', short: true }
    ]
    expect(findCaseByName('9', records, past, set)).toEqual({ kind: 'renamed', caseId: 'ghi', via: '9' })
    expect(findCaseByName('8', records, past, set)).toEqual({ kind: 'renamed', caseId: 'abc', via: '8' })
    expect(findCaseByName('1', records, past, set)).toEqual({ kind: 'short', caseId: 'abc', via: 'OLL 1' })
    expect(findCaseByName('7', records, past, set)).toBeUndefined()
  })
  it('opens the case with an id, in any capitalization, over another case\'s current or past short form', () => {
    const ids = ['abc', 'def', 'xyz12345']
    const cases: Array<[string, Names]> = [['abc', n('OLL XYZ12345')], ['def', n('OLL Def')]]
    expect(findCaseByName('XYZ12345', cases, [], set, ids)).toEqual({ kind: 'id', caseId: 'xyz12345' })
    expect(findCaseByName('Xyz12345', [], [{ caseId: 'abc', name: 'xyz12345', short: true }], set, ids)).toEqual({ kind: 'id', caseId: 'xyz12345' })
    expect(findCaseByName('DEF', cases, [], set, ids)).toMatchObject({ kind: 'short', caseId: 'def' }) // its own id
    expect(findCaseByName('oll xyz12345', cases, [], set, ids)).toEqual({ kind: 'current', caseId: 'abc' })
  })
  it('orders past claims by when they were let go of, from the names current at the same time', () => {
    const rev = (id: number, name: string | null, aliases: string[] = []): { id: number } & Names => ({ id, ...n(name, aliases) })
    const cases = [
      { caseId: 'a', ...rev(1, '9') }, { caseId: 'a', ...rev(3, 'Former Full') },
      { caseId: 'b', ...rev(4, 'OLL 9') }, { caseId: 'b', ...rev(5, 'Recent Owner') }
    ]
    const past = pastClaims(cases, [rev(2, 'OLL')])
    expect(past.find((p) => p.name === '9')).toEqual({ caseId: 'b', name: '9', short: true })
    // 'Orient 3' was current while the set was called Orient; 'Orient 4' never was.
    const renamed = pastClaims(
      [{ caseId: 'a', ...rev(2, 'OLL 2', ['Orient 3']) }, { caseId: 'a', ...rev(5, 'Orient 4') }, { caseId: 'a', ...rev(6, 'Other') }],
      [rev(1, 'OLL'), rev(3, 'Orient'), rev(4, 'OLL')]
    )
    expect(renamed.filter((p) => p.short).map((p) => p.name).sort()).toEqual(['2', '2', '3'])
    expect(pastClaims([{ caseId: 'a', ...rev(3, 'OLL 1') }, { caseId: 'a', ...rev(4, 'Other') }], [rev(5, 'OLL')]).some((p) => p.short)).toBe(false)
  })
  it('serves every form in place, and redirects other spellings of the canonical ones and old ones', () => {
    const at = (segment: string, record: Names = n('OLL Big Fish', ['OLL Fishy']), urlName = 'Big Fish'): unknown => {
      const found = findCaseByName(segment.replaceAll('_', ' '), [['a', record]], [], ['OLL'])
      if (found === undefined) throw new Error(segment)
      return caseRoute(found, segment, record, ['OLL'], urlName)
    }
    const serve = { action: 'serve' }
    const moved = { action: 'redirect', status: 301 }
    for (const s of ['Big_Fish', 'OLL_Big_Fish', 'OLL_Fishy', 'oll_fishy', 'Fishy', 'fishy']) expect(at(s), s).toEqual(serve)
    for (const s of ['big_fish', 'oll_big_fish']) expect(at(s), s).toEqual(moved)
    expect(at('1', n('1'), '1')).toEqual(serve)
    expect(caseRoute({ kind: 'renamed', caseId: 'a', via: '9' }, '9', n('OLL 1'), ['OLL'], '1')).toEqual({ action: 'redirect', status: 302 })
  })
  it('loads an alias or a short form spelled exactly in place, even if it reads like the canonical short form', () => {
    const serve = { action: 'serve' }
    const route = (segment: string, record: Names): unknown => {
      const found = findCaseByName(segment.replaceAll('_', ' '), [['a', record]], [], ['OLL', 'Orient'])
      if (found === undefined) throw new Error(segment)
      return caseRoute(found, segment, record, ['OLL', 'Orient'], 'Big Fish')
    }
    for (const s of ['big_fish', 'BIG_fish']) expect(route(s, n('OLL Big Fish', ['big fish'])), s).toEqual(serve)
    expect(route('big_fish', n('OLL Big Fish', ['Orient big fish']))).toEqual(serve)
    expect(route('BIG_fish', n('OLL Big Fish', ['Orient big fish']))).toEqual({ action: 'redirect', status: 301 })
  })
  it('makes no short form or name that is only ".html", which can\'t be routed', () => {
    for (const rest of ['.html', '.html.html']) {
      expect(shortForms(`OLL ${rest}`, set)).toEqual([])
      expect(caseNameProblem(n(rest))).toEqual({ kind: 'badPath', name: rest })
      expect(caseNameProblem(n('N', [rest]))).toEqual({ kind: 'badPath', name: rest })
    }
    expect(shortForms('OLL x.html', set)).toEqual(['x.html'])
    expect(shortForms('OLL .HTML', set)).toEqual(['.HTML'])
    expect(caseNameProblem(n('OLL .html'))).toBeUndefined()
  })
  it('refuses a save that would make a name, alias or short form equal another case\'s', () => {
    const others: Array<[string, Names]> = [['abc', n('OLL 1', ['Fish'])], ['def', n('2')]]
    const clash = (mine: Names, previous: Names = n(null), ids: string[] = []): unknown => shortFormClash(mine, previous, others, set, ids)
    expect(clash(n('1'))).toEqual({ kind: 'taken', name: '1', address: '1', caseId: 'abc' }) // name against short form
    expect(clash(n('X', ['1']))).toMatchObject({ address: '1', caseId: 'abc' }) // alias against short form
    expect(clash(n('OLL 2'))).toEqual({ kind: 'taken', name: 'OLL 2', address: '2', caseId: 'def' }) // short form against name
    expect(clash(n('X', ['oll_FISH']))).toMatchObject({ address: 'FISH', caseId: 'abc' }) // short form against alias
    expect(clash(n('Orientation of the Last Layer 1'))).toMatchObject({ address: '1', caseId: 'abc' }) // short against short
    expect(clash(n('OLL abc12345'), n(null), ['abc12345'])).toEqual({ kind: 'id', name: 'OLL abc12345', address: 'abc12345', caseId: 'abc12345' })
    expect(clash(n('OLL 3', ['3', 'Orientation of the Last Layer 3']))).toBeUndefined() // all its own
    expect(clash(n('OLL1', ['OLL-2']))).toBeUndefined()
    // A clash the case already has, as a set rename can leave, doesn't stop other edits.
    expect(clash(n('OLL 2', ['New']), n('OLL 2'))).toBeUndefined()
    expect(clash(n('OLL 2', ['OLL 1']), n('OLL 2'))).toMatchObject({ address: '1' })
  })
  it('lets a set swap pass an address to a case that never shared it', () => {
    const cases: Array<[string, Names]> = [['a', n('OLL 1')], ['b', n('Orient 1')]]
    expect(setShortFormClash(cases, ['OLL'], ['Orient'])).toBeUndefined()
  })
  it('lets a set name be dropped where cases share an address that is a case\'s id anyway', () => {
    const cases: Array<[string, Names]> = [['a', n('OLL c')], ['b', n('Orient c')]]
    expect(setShortFormClash(cases, ['OLL', 'Orient'], ['Orient'], ['a', 'b', 'c'])).toBeUndefined()
  })
  it('refuses set names that change the kind of a claim on a shared address', () => {
    const cases: Array<[string, Names]> = [['a', n('New 9', ['Old 9'])], ['b', n('Static 9')]]
    expect(setShortFormClash(cases, ['Static', 'Old'], ['Static', 'New'])).toEqual({ kind: 'short', address: '9', caseIds: ['a', 'b'] })
    expect(setShortFormClash(cases, ['Static', 'Old'], ['Static', 'Old', 'Other'])).toBeUndefined()
  })
  it('breaks a tie between claims let go of at once as the URL was decided while they stood', () => {
    const rev = (id: number, name: string | null, aliases: string[] = []): { id: number } & Names => ({ id, ...n(name, aliases) })
    const sets = [rev(3, 'Old', ['Other']), rev(4, 'Fresh')]
    const first = (cases: Array<{ caseId: string, id: number } & Names>): string | undefined =>
      pastClaims(cases, sets).find((p) => p.name === '9')?.caseId
    expect(first([{ caseId: 'a', ...rev(1, 'Alpha', ['Old 9']) }, { caseId: 'b', ...rev(2, 'Other 9') }])).toBe('b') // a name's short form over an alias's
    expect(first([{ caseId: 'a', ...rev(1, 'Old 9') }, { caseId: 'b', ...rev(2, 'Other 9') }])).toBe('a') // equals: the case listed first
    expect(first([{ caseId: 'a', ...rev(1, 'A', ['Old 9']) }, { caseId: 'b', ...rev(2, 'B', ['Other 9']) }])).toBe('a')
  })
  it('judges whether a name\'s URL can be routed by what the router is given', () => {
    for (const name of ['.html', '.html.html', '%2Ehtml', '.%68tml', '%252Ehtml', '.', '..', `%${'25'.repeat(15)}41`]) expect(routable(name), name).toBe(false)
    for (const name of ['.html.html.html', 'x.html', 'index.html', '.HTML', 'OLL .html', 'OLL %2Ehtml', '%', '100%', '%zz', '%2e']) expect(routable(name), name).toBe(true)
    expect(shortForms('OLL %2Ehtml', set)).toEqual([])
    expect(caseNameProblem(n('.html.html.html'))).toBeUndefined()
    expect(caseNameProblem(n('%2Ehtml'))).toEqual({ kind: 'badPath', name: '%2Ehtml' })
  })
  it('lets a claim of a new kind on an address it already had be refused', () => {
    const others: Array<[string, Names]> = [['a', n('Orient 72')]]
    const clash = (mine: Names, previous: Names): unknown => shortFormClash(mine, previous, others, ['OLL', 'Orient'])
    expect(clash(n('OLL 72'), n('72'))).toMatchObject({ address: '72', caseId: 'a' }) // a full name becomes a short form
    expect(clash(n('OLL 72'), n('Z', ['OLL 72']))).toMatchObject({ address: '72' }) // an alias's becomes the name's
    expect(clash(n('OLL 72', ['New']), n('OLL 72'))).toBeUndefined()
  })
  it('refuses set names that would make a short form equal another case\'s short form, name, alias or id', () => {
    const cases: Array<[string, Names]> = [['a', n('OLL 1')], ['b', n('Orient 1')], ['c', n('Orient 2', ['OLL 2'])]]
    expect(setShortFormClash(cases, [], ['OLL'])).toBeUndefined()
    expect(setShortFormClash(cases, ['OLL'], ['OLL', 'Orient'])).toEqual({ kind: 'short', address: '1', caseIds: ['b', 'a'] })
    expect(setShortFormClash(cases, [], ['orient', 'oll'])?.address).toBe('1')
    expect(setShortFormClash(cases.slice(2), [], ['OLL', 'Orient'])).toBeUndefined() // one case, both ways
    // Already clashing, with every address staying put: nothing new.
    expect(setShortFormClash(cases, ['OLL', 'Orient'], ['OLL', 'Orient', 'Other'])).toBeUndefined()
    expect(setShortFormClash(cases, ['OLL', 'Orient'], [])).toBeUndefined()
    // Dropping a name can change which of the cases sharing an address it opens.
    expect(setShortFormClash(cases, ['OLL', 'Orient'], ['Orient'])).toEqual({ kind: 'moved', address: '1', caseIds: ['b', 'a'] })
    // A third case joining an old clash is new.
    expect(setShortFormClash([...cases, ['d', n('Ori 1')]], ['OLL', 'Orient'], ['OLL', 'Orient', 'Ori'])?.caseIds[0]).toBe('d')
    expect(setShortFormClash([['a', n('OLL 1')], ['b', n('1')]], [], ['OLL'])).toEqual({ kind: 'name', address: '1', caseIds: ['a', 'b'] })
    expect(setShortFormClash([['a', n('OLL x')], ['b', n('Y', ['X'])]], [], ['OLL'])).toMatchObject({ kind: 'name' })
    expect(setShortFormClash([['a', n('OLL XYZ')]], [], ['OLL'], ['a', 'xyz'])).toEqual({ kind: 'id', address: 'XYZ', caseIds: ['a', 'xyz'] })
    expect(setShortFormClash([['a', n('OLL a')]], [], ['OLL'], ['a'])).toBeUndefined() // its own id
  })
})

describe('set names', () => {
  const sets: Array<[string, { name: string | null, aliases: string[] }]> = [
    ['PLL', { name: 'Permute the last layer', aliases: ['Last layer perms'] }],
    ['CPLL', { name: null, aliases: [] }],
    ['OLL', { name: null, aliases: [] }]
  ]
  const mine = (name: string | null, aliases: string[] = []): { name: string | null, aliases: string[] } => ({ name, aliases })
  it('shows a set by its name, or its id when it has none', () => {
    expect(setLabel('PLL', 'Permute the last layer')).toBe('Permute the last layer')
    expect(setLabel('CPLL', undefined)).toBe('CPLL')
  })
  it('keeps names unique across sets, ids included', () => {
    expect(setNameClash(mine('permute THE last layer'), 'OLL', sets)).toEqual({ name: 'permute THE last layer', setId: 'PLL' })
    expect(setNameClash(mine('pll'), 'OLL', sets)?.setId).toBe('PLL')
    expect(setNameClash(mine('cpll'), 'OLL', sets)?.setId).toBe('CPLL')
    expect(setNameClash(mine('Permute the last layer'), 'PLL', sets)).toBeUndefined()
    expect(setNameClash(mine('OLL'), 'OLL', sets)).toBeUndefined()
    expect(setNameClash(mine('Orient the last layer'), 'OLL', sets)).toBeUndefined()
    expect(setNameClash(mine(null), 'OLL', sets)).toBeUndefined()
  })
  it('keeps aliases unique across set names, aliases and ids', () => {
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
    expect(setIdForName('Orient_the_last_layer', sets)).toBeUndefined()
    expect(setIdForName('', sets)).toBeUndefined()
  })
  it('lets a set\'s id beat another set\'s name or alias', () => {
    const clashing: typeof sets = [['A', { name: 'OLL', aliases: ['cpll'] }], ...sets]
    expect(setIdForName('OLL', clashing)).toBe('OLL')
    expect(setIdForName('CPLL', clashing)).toBe('CPLL')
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
    expect(setPath('PLL')).toBe('/set/PLL')
    expect(setPath('PLL', 'action=history')).toBe('/set/PLL?action=history')
  })
})

describe('method names', () => {
  it('puts a method page at its name, spaces as underscores', () => {
    expect(methodPath('CFOP')).toBe('/method/CFOP')
    expect(methodPath('Petrus method', 'action=edit')).toBe('/method/Petrus_method?action=edit')
    expect(methodPath('100% Roux')).toBe('/method/100%25_Roux')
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
    const r = { name: 'CFOP', aliases: ['Fridrich'], setIds: ['F2L', 'OLL', 'PLL'], body: '' }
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
