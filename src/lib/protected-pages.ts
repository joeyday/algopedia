// The list of protected pages (config/protected-pages.txt): pages whose
// community text can't be edited. Pages are listed by their ids, which never
// change, so renaming a page, or a change of how an alg is written, can't
// unprotect it or protect another.
import { isPageId } from './page-ids'

/**
 * The ids in the file's text, one per line, with `#` comments and blank lines
 * ignored. A line that isn't an id is an error, so a mistake (a name, a path or
 * a sequence, which is how pages were listed before) shows at once and isn't
 * silently ignored, leaving a page unprotected.
 */
export function parseProtectedPages (text: string): Set<string> {
  const ids = new Set<string>()
  for (const [i, line] of text.split('\n').entries()) {
    const entry = line.replace(/#.*/, '').trim()
    if (entry === '') continue
    if (!isPageId(entry)) throw new Error(`config/protected-pages.txt line ${i + 1}: “${entry}” is not a page id (eight lowercase letters and digits).`)
    ids.add(entry)
  }
  return ids
}
