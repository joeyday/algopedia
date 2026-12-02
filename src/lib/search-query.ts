// Reading a search query (see "Search" in docs/design-spec.md): the words
// outside quotes are keywords, and each quoted run is a move sequence to find
// inside algs, canonicalized the way alg sequences are.
import { AlgSyntaxError, formatMoves, parseAlg } from './analyzer/notation'

/** Longest query read; the rest is ignored. */
export const MAX_QUERY_CHARS = 200
/** Most keywords used; the rest are ignored. */
export const MAX_KEYWORDS = 12
/** Most quoted sequences used. */
export const MAX_PHRASES = 3

export interface ParsedQuery {
  /** The query as typed, trimmed and cut to the limit. */
  text: string
  /** Folded words, in order, each once. Nothing is a stop word, so `R`, `U` and `F2` stay. */
  keywords: string[]
  /** Quoted move sequences, canonical, as an alg keeps them (`R U R′ U′`). Case matters in them: `r` is `Rw`. */
  sequences: string[]
}

/** Case and accents removed, and every kind of prime an ASCII apostrophe: `R′` is the keyword `r'`. */
export function foldWord (word: string): string {
  return word.replace(/[′’‘´]/g, "'").normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
}

/** The words of a text: runs of letters, digits and apostrophes, folded. A word's leading apostrophes are dropped and its trailing ones become one. */
export function words (text: string): string[] {
  return foldWord(text).split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+/, '').replace(/'+$/, (m) => (m === '' ? '' : "'")))
    .filter((w) => w !== '')
}

/**
 * A query's keywords and quoted sequences. A quoted run that doesn't read as an
 * alg (`"hello"`) falls back to being keywords, so it still finds something.
 */
export function parseQuery (input: string): ParsedQuery {
  const text = input.trim().slice(0, MAX_QUERY_CHARS).trim()
  const sequences: string[] = []
  const loose: string[] = []
  let rest = ''
  let last = 0
  for (const m of text.matchAll(/["“]([^"“”]*)["”]/g)) {
    rest += ` ${text.slice(last, m.index)} `
    last = m.index + m[0].length
    const quoted = m[1] ?? ''
    try {
      const { moves, typedClosing } = parseAlg(quoted)
      sequences.push(formatMoves([...moves, ...typedClosing]))
    } catch (e) {
      if (!(e instanceof AlgSyntaxError)) throw e
      loose.push(quoted)
    }
  }
  rest += ` ${text.slice(last)} ${loose.join(' ')}`
  return {
    text,
    keywords: [...new Set(words(rest.replace(/["“”]/g, ' ')))].slice(0, MAX_KEYWORDS),
    sequences: [...new Set(sequences)].slice(0, MAX_PHRASES)
  }
}
