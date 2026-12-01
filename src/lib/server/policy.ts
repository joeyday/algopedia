// Who may write what, right now: the kill switch, page protection and rate
// limits (see "Abuse controls" in docs/design-spec.md).
import { EDITING_DISABLED, IP_HASH_KEY, TRUSTED_PROXY_HOPS } from 'astro:env/server'
import protectedText from '../../../config/protected-pages.txt?raw'
import { recentWritesFrom } from './algs'
import { sql } from './db'
import { writeErrors } from '../../copy'
import { casePath, setPath } from '../alg-url'
import { methodPath } from '../method-names'
import { clientIp, hashIp, type IpHashes } from './ip'

const PROTECTED = new Set(
  protectedText.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
)

export const LIMITS = {
  editsPer10Min: 60,
  newAlgsPerHour: 120,
  bodyMaxChars: 50_000,
  summaryMaxChars: 200
}

export const editingDisabled = (): boolean => EDITING_DISABLED
export const isProtected = (canonical: string): boolean => PROTECTED.has(canonical)
/** Case pages are listed in the protected-pages file by their path, such as /set/PLL/1x2y3z4w. */
export const isProtectedCase = (setId: string, caseId: string): boolean => PROTECTED.has(casePath(setId, caseId))
/** Set pages are listed by their path too, such as /set/PLL. */
export const isProtectedSet = (setId: string): boolean => PROTECTED.has(setPath(setId))
/** Methods by the path of their current name, such as /method/CFOP; a protected method can't be renamed. */
export const isProtectedMethod = (name: string): boolean => PROTECTED.has(methodPath(name))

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
