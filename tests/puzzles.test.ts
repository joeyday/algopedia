// Puzzle names and paths, and the method form's rules about a method's puzzle:
// everything about puzzles that needs no database.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SET_PUZZLE_ID, setsOfPuzzle, ALG_SETS, SET_ID } from '../src/lib/analyzer/sets'
import { casePath, setPath } from '../src/lib/alg-url'
import { methodPath } from '../src/lib/method-names'
import {
  cleanPuzzleName, isCanonicalPuzzleSlug, parsePuzzleAliases, puzzleKey, puzzleNameClash, puzzleNameFromSlug, puzzleNameProblem,
  puzzlePath, puzzleRoute, readTimes, samePuzzleRecord, spellTimes
} from '../src/lib/puzzle-names'
import { methodFormError, readMethodForm } from '../src/lib/server/method-form'
import type { CurrentPuzzle } from '../src/lib/server/puzzles'
import { puzzleFormError, readPuzzleForm } from '../src/lib/server/puzzle-form'
import { previewNames } from '../src/lib/ui/preview-client'

describe('the multiplication sign', () => {
  it('reads an x between digits as ×, and only there', () => {
    expect(readTimes('3x3x3')).toBe('3×3×3')
    expect(readTimes('2x2')).toBe('2×2')
    expect(readTimes('Pyraminx')).toBe('Pyraminx')
    expect(readTimes('x3')).toBe('x3')
    expect(readTimes('3x')).toBe('3x')
    expect(readTimes('3 x 3')).toBe('3 x 3')
    expect(readTimes('3×3×3')).toBe('3×3×3')
    expect(readTimes('3X3X3')).toBe('3×3×3')
    expect(readTimes('4X4x4 XL')).toBe('4×4×4 XL')
    expect(readTimes('X3 Xmas')).toBe('X3 Xmas')
  })
  it('spells it as an x between digits in a URL, and leaves any other × alone', () => {
    expect(spellTimes('3×3×3')).toBe('3x3x3')
    expect(spellTimes('3 × 3')).toBe('3 × 3')
    expect(spellTimes(readTimes('4x4x4 cube'))).toBe('4x4x4 cube')
  })
  it('is cleaned and read in a name typed in a form', () => {
    expect(cleanPuzzleName('  3x3x3   cube ')).toBe('3×3×3 cube')
    const form = new FormData()
    form.set('name', ' 4x4x4 ')
    form.set('aliases', '4x4\nRevenge\n4×4\n 4x4x4 ')
    form.set('body', 'About')
    expect(readPuzzleForm(form).record).toEqual({ name: '4×4×4', aliases: ['4×4', 'Revenge'], body: 'About' })
    form.set('name', '5X5X5')
    expect(readPuzzleForm(form).record.name).toBe('5×5×5')
  })
  it('is read the same in the live preview as in a save', () => {
    expect(previewNames('puzzle', ' 2x2x2 ', '2x2\nPocket cube')).toEqual({ name: '2×2×2', aliases: ['2×2', 'Pocket cube'] })
  })
})

describe('puzzle paths', () => {
  it('spell × as x, spaces as underscores', () => {
    expect(puzzlePath('3×3×3')).toBe('/puzzle/3x3x3')
    expect(puzzlePath('Square-1')).toBe('/puzzle/Square-1')
    expect(puzzlePath('3×3×3 One-Handed', 'action=edit')).toBe('/puzzle/3x3x3_One-Handed?action=edit')
    expect(puzzlePath('Pyraminx')).toBe('/puzzle/Pyraminx')
    expect(puzzlePath('A × B')).toBe('/puzzle/A_%C3%97_B')
  })
  it('nest methods, sets and cases below the puzzle', () => {
    const p = puzzlePath('3×3×3')
    expect(methodPath(p, 'CFOP')).toBe('/puzzle/3x3x3/method/CFOP')
    expect(setPath(p, 'PLL', 'action=history')).toBe('/puzzle/3x3x3/set/PLL?action=history')
    expect(casePath(p, 'PLL', 'abc', '', 'T-perm')).toBe('/puzzle/3x3x3/set/PLL/T-perm')
    expect(casePath(p, 'PLL', 'abc')).toBe('/puzzle/3x3x3/set/PLL/abc')
  })
  it('read a segment back as the name it spells', () => {
    expect(puzzleNameFromSlug('3x3x3')).toBe('3×3×3')
    expect(puzzleNameFromSlug('3%C3%973%C3%973')).toBe('3×3×3')
    expect(puzzleNameFromSlug('3x3x3_One-Handed')).toBe('3×3×3 One-Handed')
    expect(puzzleNameFromSlug('Pyraminx')).toBe('Pyraminx')
    expect(puzzleNameFromSlug('%E0%A4%A')).toBeUndefined()
  })
  it('know the one spelling that is canonical, and redirect the others', () => {
    expect(isCanonicalPuzzleSlug('3x3x3', '3×3×3')).toBe(true)
    expect(isCanonicalPuzzleSlug('3%C3%973%C3%973', '3×3×3')).toBe(false)
    expect(isCanonicalPuzzleSlug('3X3X3', '3×3×3')).toBe(false)
    expect(isCanonicalPuzzleSlug('3x3x3_one-handed', '3×3×3 One-Handed')).toBe(false)
    const puzzle = { name: '3×3×3' }
    expect(puzzleRoute({ kind: 'current', puzzle }, '3x3x3')).toEqual({ action: 'serve' })
    expect(puzzleRoute({ kind: 'current', puzzle }, '3%C3%973%C3%973')).toEqual({ action: 'redirect', status: 301 })
    expect(puzzleRoute({ kind: 'alias', puzzle }, '3x3')).toEqual({ action: 'serve' })
    expect(puzzleRoute({ kind: 'renamed', puzzle }, 'Cube')).toEqual({ action: 'redirect', status: 302 })
  })
})

describe('puzzle names', () => {
  it('follow the rules for method names', () => {
    const named = (name: string, aliases: string[] = []): { name: string, aliases: string[] } => ({ name, aliases })
    expect(puzzleNameProblem(named(''))).toEqual({ kind: 'missing' })
    expect(puzzleNameProblem(named('x'.repeat(61)))).toEqual({ kind: 'tooLong', name: 'x'.repeat(61) })
    expect(puzzleNameProblem(named('3×3×3/4×4×4'))).toEqual({ kind: 'badPath', name: '3×3×3/4×4×4' })
    expect(puzzleNameProblem(named('3×3×3', ['..']))).toEqual({ kind: 'badPath', name: '..' })
    expect(puzzleNameProblem(named('3×3×3', Array.from({ length: 31 }, (_, i) => `a${i}`)))).toEqual({ kind: 'tooManyAliases' })
    expect(puzzleNameProblem(named('3×3×3', Array.from({ length: 30 }, (_, i) => `a${i}`)))).toBeUndefined()
    expect(puzzleFormError({ name: '', aliases: [], body: '' }, '')).toMatch(/needs a name/)
  })
  it('compare an x between digits and a × as the same name, and spaces as underscores', () => {
    expect(puzzleKey('3x3x3')).toBe(puzzleKey('3×3×3'))
    expect(puzzleKey('3X3X3')).toBe(puzzleKey('3×3×3'))
    expect(puzzleKey('Square_1')).toBe(puzzleKey('square 1'))
    expect(puzzleKey('Pyraminx')).not.toBe(puzzleKey('Pyrami×'))
  })
  it('are unique across puzzles, aliases included', () => {
    const others: Array<[number, { name: string, aliases: string[] }]> = [[1, { name: '3×3×3', aliases: ['3×3', 'Cube'] }], [2, { name: 'Pyraminx', aliases: [] }]]
    expect(puzzleNameClash({ name: '2×2×2', aliases: [] }, undefined, others)).toBeUndefined()
    expect(puzzleNameClash({ name: '2×2×2', aliases: ['cube'] }, undefined, others)).toEqual({ name: 'cube', id: 1 })
    expect(puzzleNameClash({ name: '3x3', aliases: [] }, undefined, others)).toEqual({ name: '3x3', id: 1 })
    expect(puzzleNameClash({ name: 'pyraminx', aliases: [] }, 1, others)).toEqual({ name: 'pyraminx', id: 2 })
    expect(puzzleNameClash({ name: '3×3×3', aliases: ['3×3'] }, 1, others)).toBeUndefined() // its own names are its own
  })
  it('read aliases as the form gives them', () => {
    expect(parsePuzzleAliases('3x3\n\n3×3\nCube\ncube', '3×3×3')).toEqual(['3×3', 'Cube'])
    expect(parsePuzzleAliases('3x3x3', '3×3×3')).toEqual([])
  })
  it('make a record the same only when everything is', () => {
    const r = { name: '3×3×3', aliases: ['Cube'], body: 'x' }
    expect(samePuzzleRecord(r, { ...r })).toBe(true)
    expect(samePuzzleRecord(r, { ...r, aliases: [] })).toBe(false)
    expect(samePuzzleRecord(r, { ...r, body: 'y' })).toBe(false)
  })
})

describe('the puzzle the sets are on', () => {
  it('is the one id in the 012 migration, and has every set', () => {
    expect(readFileSync(new URL('../db/migrations/012_puzzles.sql', import.meta.url), 'utf8')).toContain(`'${SET_PUZZLE_ID}'`)
    expect(setsOfPuzzle(SET_PUZZLE_ID)).toEqual(ALG_SETS)
  })
  it('is the only puzzle with sets, until sets are user-defined', () => {
    expect(setsOfPuzzle('abcd1234')).toEqual([])
  })
})

describe('the method form and a method\'s puzzle', () => {
  const puzzle = (id: number, pageId: string, name: string): CurrentPuzzle => ({ id, pageId, name, aliases: [], body: '', revisionId: id })
  const puzzles = [puzzle(1, SET_PUZZLE_ID, '3×3×3'), puzzle(2, 'abcd1234', '4×4×4')]
  const form = (fields: Record<string, string | string[]>): FormData => {
    const f = new FormData()
    for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x)
    return f
  }
  const sets = [SET_ID.F2L, SET_ID.OLL, SET_ID.PLL]

  it('reads the puzzle by its page id, with that puzzle\'s sets', () => {
    const { record } = readMethodForm(form({ puzzle: SET_PUZZLE_ID, name: 'CFOP', set: sets }), puzzles)
    expect(record).toMatchObject({ puzzleId: 1, name: 'CFOP', setIds: sets })
  })
  it('keeps no set of a puzzle that has none', () => {
    const { record } = readMethodForm(form({ puzzle: 'abcd1234', name: 'Yau', set: sets }), puzzles)
    expect(record).toMatchObject({ puzzleId: 2, setIds: [] })
  })
  it('clears the sets when an edit moves the method to another puzzle, and keeps them when it stays', () => {
    expect(readMethodForm(form({ puzzle: 'abcd1234', name: 'CFOP', set: sets }), puzzles, 1).record.setIds).toEqual([])
    expect(readMethodForm(form({ puzzle: SET_PUZZLE_ID, name: 'CFOP', set: sets }), puzzles, 2).record.setIds).toEqual([])
    expect(readMethodForm(form({ puzzle: SET_PUZZLE_ID, name: 'CFOP', set: sets }), puzzles, 1).record.setIds).toEqual(sets)
  })
  it('refuses a missing or unknown puzzle', () => {
    for (const puzzleField of [{}, { puzzle: '' }, { puzzle: 'nope1234' }]) {
      const { record, summary } = readMethodForm(form({ ...puzzleField, name: 'CFOP' }), puzzles)
      expect(record.puzzleId).toBe(0)
      expect(methodFormError(record, summary)).toMatch(/Choose the puzzle/)
    }
  })
})
