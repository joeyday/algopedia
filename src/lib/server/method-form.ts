// Reading and checking the method form, shared by creating a method and editing one.
import { setsOfPuzzle } from '../analyzer/sets'
import { NAME_LIMITS, cleanName } from '../case-names'
import { methodNameProblem, methodPath, parseMethodAliases, parseSetIds, type MethodRecord } from '../method-names'
import { puzzlePath } from '../puzzle-names'
import type { SaveMethodResult } from './methods'
import type { CurrentPuzzle } from './puzzles'
import { disallowedLinks } from '../markdown'
import { LIMITS } from '../limits'
import { escapeHtml } from '../ui/format'
import { writeErrors } from '../../copy'

/**
 * The method form as posted. The puzzle is one of `puzzles`, by its page id; a
 * missing or unknown one reads as no puzzle (`puzzleId` is 0, which `methodFormError`
 * refuses). `was` is the puzzle the method is on now, when it's being edited:
 * changing it clears the method's sets, since they belong to the old puzzle's.
 * Only the chosen puzzle's sets are read, so a set of another puzzle is never kept.
 */
export function readMethodForm (form: FormData, puzzles: readonly CurrentPuzzle[], was?: number): { record: MethodRecord, summary: string } {
  const name = cleanName(String(form.get('name') ?? ''))
  const puzzle = puzzles.find((p) => p.pageId === String(form.get('puzzle') ?? ''))
  const known = new Set(setsOfPuzzle(puzzle?.pageId ?? '').map((s) => s.id))
  return {
    record: {
      puzzleId: puzzle?.id ?? 0,
      name,
      aliases: parseMethodAliases(String(form.get('aliases') ?? '').replace(/\r\n/g, '\n'), name),
      setIds: was !== undefined && puzzle?.id !== was ? [] : parseSetIds(form.getAll('set').map(String), known),
      body: String(form.get('body') ?? '').replace(/\r\n/g, '\n')
    },
    summary: String(form.get('summary') ?? '').trim()
  }
}

/** Why the form can't be saved as it is, or undefined if it can. */
export function methodFormError (record: MethodRecord, summary: string): string | undefined {
  if (record.puzzleId === 0) return writeErrors.methodPuzzleMissing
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

/** The message for a refused save, create or restore: plain text, or HTML for a name clash. `puzzleName` is the puzzle the method was saved to, which the clashing method is on too. */
export function methodRefusal (r: Exclude<SaveMethodResult, { ok: true }>, restoring: boolean, puzzleName: string): { error?: string, errorHtml?: string } {
  if (r.reason === 'nameTaken') return { errorHtml: writeErrors.methodNameTaken(escapeHtml(r.name), escapeHtml(r.otherName), methodPath(puzzlePath(puzzleName), r.otherName)) }
  if (r.reason === 'idTaken') return { error: writeErrors.nameIsId(r.name, r.id) }
  if (r.reason === 'conflict') return { error: restoring ? writeErrors.historyConflict : writeErrors.editConflict }
  return { error: restoring ? writeErrors.alreadyCurrent : writeErrors.noChange }
}
