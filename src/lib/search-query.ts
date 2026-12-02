// Reading a search query (see "Search" in docs/design-spec.md). All JavaScript
// does is find the quoted runs, each a move sequence to find inside algs,
// canonicalized the way alg sequences are. Everything else is left as typed and
// goes to Postgres, whose search_terms function splits and folds it the way the
// index was, so the two sides can't disagree about what a word is.
import { AlgSyntaxError, formatMoves, parseAlg } from './analyzer/notation'

/** Longest query read; the rest is ignored. */
export const MAX_QUERY_CHARS = 200
/** Most quoted sequences used. */
export const MAX_PHRASES = 3

export interface ParsedQuery {
  /** The query as typed, trimmed, cut to the limit and without control characters. */
  text: string
  /** The words outside quotes, as typed, plus any quoted run that isn't an alg. Split and folded by `search_terms`. */
  rest: string
  /**
   * Quoted move sequences, canonical, as an alg keeps them (`R U R′ U′`). Case
   * matters in them: `r` is `Rw`. A closing rotation typed in brackets at the end
   * is dropped, since the analyzer works that rotation out itself, so a whole alg
   * typed as it was submitted finds that alg; any other rotation is kept as typed.
   */
  sequences: string[]
}

export function parseQuery (input: string): ParsedQuery {
  // Control characters, a NUL above all (which Postgres refuses), count as spaces.
  const text = input.replace(/\p{Cc}/gu, ' ').trim().slice(0, MAX_QUERY_CHARS).trim()
  const sequences: string[] = []
  const loose: string[] = []
  let rest = ''
  let last = 0
  for (const m of text.matchAll(/["“]([^"“”]*)["”]/g)) {
    rest += ` ${text.slice(last, m.index)} `
    last = m.index + m[0].length
    const quoted = m[1] ?? ''
    try {
      sequences.push(formatMoves(parseAlg(quoted).moves))
    } catch (e) {
      if (!(e instanceof AlgSyntaxError)) throw e
      loose.push(quoted)
    }
  }
  rest += ` ${text.slice(last)} ${loose.join(' ')}`
  return {
    text,
    rest: rest.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim(),
    sequences: [...new Set(sequences)].slice(0, MAX_PHRASES)
  }
}
