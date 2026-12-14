// Reading and checking the puzzle form, shared by creating a puzzle and editing one.
import { NAME_LIMITS } from '../case-names'
import { cleanPuzzleName, parsePuzzleAliases, puzzleNameProblem, puzzlePath, type PuzzleRecord } from '../puzzle-names'
import type { SavePuzzleResult } from './puzzles'
import { disallowedLinks } from '../markdown'
import { LIMITS } from '../limits'
import { escapeHtml } from '../ui/format'
import { writeErrors } from '../../copy'

/** The puzzle form as posted. An `x` between digits in a name or alias is stored as `×`. */
export function readPuzzleForm (form: FormData): { record: PuzzleRecord, summary: string } {
  const name = cleanPuzzleName(String(form.get('name') ?? ''))
  return {
    record: {
      name,
      aliases: parsePuzzleAliases(String(form.get('aliases') ?? '').replace(/\r\n/g, '\n'), name),
      body: String(form.get('body') ?? '').replace(/\r\n/g, '\n')
    },
    summary: String(form.get('summary') ?? '').trim()
  }
}

/** Why the form can't be saved as it is, or undefined if it can. */
export function puzzleFormError (record: PuzzleRecord, summary: string): string | undefined {
  const problem = puzzleNameProblem(record)
  if (problem?.kind === 'missing') return writeErrors.puzzleNameMissing
  if (problem?.kind === 'tooManyAliases') return writeErrors.tooManyAliases(NAME_LIMITS.aliasesMax)
  if (problem?.kind === 'tooLong') return writeErrors.nameTooLong(problem.name, NAME_LIMITS.nameMaxChars)
  if (problem?.kind === 'badPath') return writeErrors.puzzleNameBadPath(problem.name)
  if (record.body.length > LIMITS.bodyMaxChars) return writeErrors.bodyTooLong(LIMITS.bodyMaxChars)
  if (summary.length > LIMITS.summaryMaxChars) return writeErrors.summaryTooLong(LIMITS.summaryMaxChars)
  const bad = disallowedLinks(record.body)
  if (bad.length > 0) return writeErrors.disallowedLinks(bad.join(', '))
  return undefined
}

/** The message for a refused save, create or restore: plain text, or HTML for a name clash. */
export function puzzleRefusal (r: Exclude<SavePuzzleResult, { ok: true }>, restoring: boolean): { error?: string, errorHtml?: string } {
  if (r.reason === 'nameTaken') return { errorHtml: writeErrors.puzzleNameTaken(escapeHtml(r.name), escapeHtml(r.otherName), puzzlePath(r.otherName)) }
  if (r.reason === 'idTaken') return { error: writeErrors.nameIsId(r.name, r.id) }
  if (r.reason === 'conflict') return { error: restoring ? writeErrors.historyConflict : writeErrors.editConflict }
  return { error: restoring ? writeErrors.alreadyCurrent : writeErrors.noChange }
}
