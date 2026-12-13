// Who may write what, right now: the kill switch, page protection and rate
// limits (see "Abuse controls" in docs/design-spec.md).
import { EDITING_DISABLED, IP_HASH_KEY, TRUSTED_PROXY_HOPS } from 'astro:env/server'
import protectedText from '../../../config/protected-pages.txt?raw'
import { recentWritesFrom } from './algs'
import { sql } from './db'
import { writeErrors } from '../../copy'
import { parseProtectedPages } from '../protected-pages'
import { clientIp, hashIp, type IpHashes } from './ip'

const PROTECTED = parseProtectedPages(protectedText)

export const LIMITS = {
  editsPer10Min: 60,
  newAlgsPerHour: 120,
  bodyMaxChars: 50_000,
  summaryMaxChars: 200
}

export const editingDisabled = (): boolean => EDITING_DISABLED
/** Whether a page is protected, by its id: an alg's, a set's, a case's or a method's, the one id for the page whatever its names. */
export const isProtected = (pageId: string): boolean => PROTECTED.has(pageId)

export function editorHashes (request: Request, clientAddress: string): IpHashes {
  return hashIp(clientIp(request, clientAddress, TRUSTED_PROXY_HOPS), IP_HASH_KEY)
}

/** A reason the write is refused, or undefined if it may go ahead. */
export async function writeRefusal (editor: IpHashes, kind: 'create' | 'edit'): Promise<string | undefined> {
  if (EDITING_DISABLED) return writeErrors.editingOff
  if ((await recentWritesFrom(sql, editor.ipHash, 'any', 10)) >= LIMITS.editsPer10Min) {
    return writeErrors.tooManyEdits
  }
  if (kind === 'create' && (await recentWritesFrom(sql, editor.ipHash, 'create', 60)) >= LIMITS.newAlgsPerHour) {
    return writeErrors.tooManyNewAlgs
  }
  return undefined
}
