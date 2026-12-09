import { describe, expect, it } from 'vitest'
import { PAGE_LIMIT, pageSizes, parsePage } from '../src/lib/set-pagination'

describe('splitting a long set into pages', () => {
  it('keeps a set of 96 cases or fewer on one page', () => {
    for (const n of [0, 1, 12, 95, 96]) expect(pageSizes(n)).toEqual([n])
  })

  it('splits ZBLS\'s 302 cases into 84, 84, 84 and 50', () => {
    expect(pageSizes(302)).toEqual([84, 84, 84, 50])
  })

  it('makes ceil(n / 96) pages, each a multiple of 12 until the last', () => {
    expect(pageSizes(97)).toEqual([60, 37])
    expect(pageSizes(192)).toEqual([96, 96])
    expect(pageSizes(193)).toEqual([72, 72, 49])
    for (let n = PAGE_LIMIT + 1; n <= 672; n++) {
      const sizes = pageSizes(n)
      expect(sizes.length, `${n}`).toBe(Math.ceil(n / PAGE_LIMIT))
      expect(sizes.reduce((a, b) => a + b, 0), `${n}`).toBe(n)
      for (const size of sizes.slice(0, -1)) expect(size % 12, `${n}`).toBe(0)
    }
  })

  it('never makes a page over 96, nor leaves fewer than 12 on the last page, from 97 to 672 cases', () => {
    for (let n = PAGE_LIMIT + 1; n <= 672; n++) {
      const sizes = pageSizes(n)
      expect(Math.max(...sizes), `${n}`).toBeLessThanOrEqual(PAGE_LIMIT)
      expect(sizes.at(-1) ?? 0, `${n}`).toBeGreaterThanOrEqual(12)
    }
  })
})

describe('reading a page number', () => {
  it('reads a plain positive integer, and 1 when there is none', () => {
    expect(parsePage(null)).toBe(1)
    expect(parsePage('1')).toBe(1)
    expect(parsePage('12')).toBe(12)
  })

  it.each(['0', '-1', '01', '1.5', 'x', '', ' 2', '2 ', '1e1'])('rejects %j', (value) => {
    expect(parsePage(value)).toBeUndefined()
  })
})
