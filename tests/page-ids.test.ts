// Page ids (see "Page ids" in docs/design-spec.md): their shape, the ones the
// code defines and the file that lists protected pages by them. Assigning them
// against a database is in tests/page-ids-db.test.ts.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { ALG_SETS, SET_ID } from '../src/lib/analyzer/sets'
import { testCases } from './case-registry'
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
  it('are never worked out from a case: nothing in the code that runs derives one', () => {
    // The rule that made them is in the one migration that carried the ids across, and in tests/case-registry.ts, which makes ids that look real. Nowhere else.
    const dir = new URL('../src/', import.meta.url)
    const files = (d: URL): URL[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(new URL(`${e.name}/`, d)) : [new URL(e.name, d)])
    for (const file of files(dir).filter((f) => /\.(ts|astro|mjs)$/.test(f.pathname))) {
      const text = readFileSync(file, 'utf8')
      expect(text, file.pathname).not.toMatch(/caseIdOf|cyrb53|Math\.imul\(h1/)
    }
  })

  it('stand-ins in the tests are all different, across every set the engine lists, and not any set\'s id', () => {
    const all = testCases().map((c) => c.id)
    expect(all.length).toBeGreaterThan(900)
    expect(new Set(all).size).toBe(all.length)
    expect(all.every(isPageId)).toBe(true)
    expect(all.some((id) => (Object.values(SET_ID) as string[]).includes(id))).toBe(false)
  })
})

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
