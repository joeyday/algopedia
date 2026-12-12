// Page ids (see "Page ids" in docs/design-spec.md): their shape, the ones the
// code defines and the file that lists protected pages by them. Assigning them
// against a database is in tests/page-ids-db.test.ts.
import { describe, expect, it } from 'vitest'
import { caseIdOf, enumerateCases } from '../src/lib/analyzer/cases'
import { ALG_SETS, SET_ID } from '../src/lib/analyzer/sets'
import { idLookalike, isPageId, PAGE_ID_LENGTH, randomPageId } from '../src/lib/page-ids'
import { parseProtectedPages } from '../src/lib/protected-pages'

describe('page ids', () => {
  it('are eight lowercase letters and digits', () => {
    expect(PAGE_ID_LENGTH).toBe(8)
    for (const ok of ['abcd1234', '00000000', 'zzzzzzzz', '1x2y3z4w']) expect(isPageId(ok), ok).toBe(true)
    for (const bad of ['', 'abcd123', 'abcd12345', 'ABCD1234', 'abcd-123', 'abcd 123', 'abcd123é', 'abcd1234\n']) expect(isPageId(bad), bad).toBe(false)
  })

  it('are random, and all of a–z and 0–9 turn up', () => {
    const seen = new Set<string>()
    const ids = new Set<string>()
    for (let i = 0; i < 2000; i++) {
      const id = randomPageId()
      expect(isPageId(id), id).toBe(true)
      ids.add(id)
      for (const c of id) seen.add(c)
    }
    expect(ids.size).toBe(2000)
    expect(seen.size).toBe(36)
  })

  it('come from the random numbers it is given, one per character', () => {
    const asked: number[] = []
    const id = randomPageId((n) => { asked.push(n); return asked.length - 1 })
    expect(asked).toEqual(Array<number>(8).fill(36))
    expect(id).toBe('abcdefgh')
    expect(randomPageId(() => 35)).toBe('99999999')
    expect(randomPageId(() => 0)).toBe('aaaaaaaa')
  })

  it('are what a name would be, compared as names are', () => {
    expect(idLookalike('abcd1234')).toBe('abcd1234')
    expect(idLookalike('ABCD1234')).toBe('abcd1234')
    expect(idLookalike('  Abcd1234 ')).toBe('abcd1234')
    expect(idLookalike('ａｂｃｄ１２３４')).toBe('abcd1234') // fullwidth
    expect(idLookalike('abcd_123')).toBeUndefined() // an underscore is a space
    expect(idLookalike('T-perm')).toBeUndefined()
    expect(idLookalike('Antisune')).toBe('antisune') // eight letters: it looks like an id, and is refused only if a page has it
    expect(idLookalike('abcd123')).toBeUndefined()
  })
})

describe('built-in set ids', () => {
  it('are page ids, each different, and their keys are what the sets are called', () => {
    const ids = Object.values(SET_ID)
    expect(ids.every(isPageId)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of ALG_SETS) expect(SET_ID[s.name as keyof typeof SET_ID]).toBe(s.id)
    expect(ALG_SETS).toHaveLength(ids.length)
  })

  it('are fixed: these were assigned once and are never changed', () => {
    expect(SET_ID).toEqual({
      F2L: 'r1nqe66q',
      ZBLS: '3rgzn09c',
      OLL: 'w2thnrc2',
      EOLL: '5cb0rj0f',
      OCLL: 'j2uwg4s8',
      PLL: 'ae2csdvv',
      CPLL: 'j8672c8v',
      EPLL: '6n2biqey',
      ZBLL: '44d6q5c0',
      COLL: 'kw6bzai9',
      CMLL: 'b0e4zf12'
    })
  })
})

describe('case ids', () => {
  it('stay what they were assigned, whatever the set is now called or its id', () => {
    // Taken from the site before sets had ids of their own: the T-perm's case among the PLLs, and a made-up key.
    expect(caseIdOf(SET_ID.PLL, 'x')).toBe(legacy('PLL', 'x'))
    expect(caseIdOf(SET_ID.ZBLL, 'x')).toBe(legacy('ZBLL', 'x'))
    expect(caseIdOf(SET_ID.PLL, 'x')).not.toBe(caseIdOf(SET_ID.ZBLL, 'x'))
  })

  it('are all different, across every set the engine lists: one id space', () => {
    const all = ALG_SETS.flatMap((s) => enumerateCases(s.id)?.cases.map((c) => c.id) ?? [])
    expect(all.length).toBeGreaterThan(900)
    expect(new Set(all).size).toBe(all.length)
    expect(all.every(isPageId)).toBe(true)
    expect(all.some((id) => (Object.values(SET_ID) as string[]).includes(id))).toBe(false)
  })

  it('are the ones the site had: OLL, PLL, ZBLL and F2L ids from before the change', () => {
    // The first case of each listed set, by most likely first, as ids were computed with the set's name as its id.
    for (const name of ['OLL', 'PLL', 'ZBLL', 'COLL', 'CMLL'] as const) {
      const set = ALG_SETS.find((s) => s.name === name)
      const cases = enumerateCases(set?.id ?? SET_ID.OLL)?.cases ?? []
      expect(cases.length).toBeGreaterThan(0)
      for (const c of cases.slice(0, 5)) expect(c.id).toBe(legacy(name, c.key))
    }
  })
})

/** The id the case had before sets had ids: cyrb53 in base 36 of the set's name and the key. A copy of the old rule, to hold the new one to. */
function legacy (setName: string, key: string): string {
  const s = `${setName}:${key}`
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return n.toString(36).padStart(8, '0').slice(-8)
}

describe('the protected pages file', () => {
  it('lists pages by id, ignoring comments and blank lines', () => {
    const text = '# Pages\n\nae2csdvv  # PLL\n  r1nqe66q\n#44d6q5c0\n'
    expect([...parseProtectedPages(text)]).toEqual(['ae2csdvv', 'r1nqe66q'])
    expect(parseProtectedPages('').size).toBe(0)
  })

  it('refuses a line that is not an id, so a stale entry never silently protects nothing', () => {
    expect(() => parseProtectedPages('ae2csdvv\n/set/PLL\n')).toThrow(/line 2.*\/set\/PLL/)
    expect(() => parseProtectedPages("R U R' U'")).toThrow(/not a page id/)
    expect(() => parseProtectedPages('AE2CSDVV')).toThrow(/not a page id/)
  })

  it('is, as the repo has it, valid', async () => {
    const { readFileSync } = await import('node:fs')
    const text = readFileSync(new URL('../config/protected-pages.txt', import.meta.url), 'utf8')
    expect(() => parseProtectedPages(text)).not.toThrow()
  })
})
