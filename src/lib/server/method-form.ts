// Reading and checking the method form, shared by creating a method and editing one.
import { ALG_SETS } from '../analyzer/sets'
import { NAME_LIMITS, cleanName } from '../case-names'
import { methodNameProblem, methodPath, parseMethodAliases, parseSetIds, type MethodRecord } from '../method-names'
import type { SaveMethodResult } from './methods'
import { disallowedLinks } from '../markdown'
import { LIMITS } from './policy'
import { escapeHtml } from '../ui/format'
import { writeErrors } from '../../copy'

const KNOWN_SETS: ReadonlySet<string> = new Set(ALG_SETS.map((s) => s.id))

export function readMethodForm (form: FormData): { record: MethodRecord, summary: string } {
  const name = cleanName(String(form.get('name') ?? ''))
  return {
    record: {
      name,
      aliases: parseMethodAliases(String(form.get('aliases') ?? '').replace(/\r\n/g, '\n'), name),
      setIds: parseSetIds(form.getAll('set').map(String), KNOWN_SETS),
      body: String(form.get('body') ?? '').replace(/\r\n/g, '\n')
    },
    summary: String(form.get('summary') ?? '').trim()
  }
}

/** Why the form can't be saved as it is, or undefined if it can. */
export function methodFormError (record: MethodRecord, summary: string): string | undefined {
  const problem = methodNameProblem(record)
  if (problem?.kind === 'missing') return writeErrors.methodNameMissing
  if (problem?.kind === 'tooManyAliases') return writeErrors.tooManyAliases(NAME_LIMITS.aliasesMax)
  if (problem?.kind === 'tooLong') return writeErrors.nameTooLong(problem.name, NAME_LIMITS.nameMaxChars)
  if (problem?.kind === 'badPath') return writeErrors.methodNameBadPath(problem.name)
  if (record.body.length > LIMITS.bodyMaxChars) return writeErrors.bodyTooLong(LIMITS.bodyMaxChars)
  if (summary.length > LIMITS.summaryMaxChars) return writeErrors.summaryTooLong(LIMITS.summaryMaxChars)
  const bad = disallowedLinks(record.body)
  if (bad.length > 0) return writeErrors.disallowedLinks(bad.join(', '))
  return undefined
}

/** The message for a refused save, create or restore: plain text, or HTML for a name clash. */
export function methodRefusal (r: Exclude<SaveMethodResult, { ok: true }>, restoring: boolean): { error?: string, errorHtml?: string } {
  if (r.reason === 'nameTaken') return { errorHtml: writeErrors.methodNameTaken(escapeHtml(r.name), escapeHtml(r.otherName), methodPath(r.otherName)) }
  if (r.reason === 'idTaken') return { error: writeErrors.nameIsId(r.name, r.id) }
  if (r.reason === 'conflict') return { error: restoring ? writeErrors.historyConflict : writeErrors.editConflict }
  return { error: restoring ? writeErrors.alreadyCurrent : writeErrors.noChange }
}
