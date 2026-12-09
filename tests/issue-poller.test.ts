import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const skill = join(__dirname, '..', '.claude', 'skills', 'implement-issues')

interface Overrides {
  labels?: string[]
  author?: string | null
  editor?: string | null
  blockers?: Array<{ number: number, state: string }>
  labeledBy?: Array<[string, string]> // [label, actor], oldest first
}

function issue (number: number, o: Overrides = {}): object {
  const labeledBy = o.labeledBy ?? [['agent-ready', 'joeyday']]
  return {
    number,
    title: `Issue ${number}`,
    author: o.author === null ? null : { login: o.author ?? 'joeyday' },
    editor: o.editor === undefined || o.editor === null ? null : { login: o.editor },
    labels: { nodes: (o.labels ?? ['agent-ready', 'ready']).map(name => ({ name })) },
    blockedBy: { nodes: o.blockers ?? [] },
    timelineItems: {
      nodes: labeledBy.map(([label, actor], i) => ({
        createdAt: `2026-12-0${i + 1}T00:00:00Z`, label: { name: label }, actor: { login: actor }
      }))
    }
  }
}

function qualify (issues: object[]): Array<{ number: number, qualifies: boolean, reason: string }> {
  const out = execFileSync('jq', ['-c', '-f', join(skill, 'qualify.jq')], { input: JSON.stringify(issues) }).toString()
  return out.trim().split('\n').map(line => JSON.parse(line))
}

function reasonFor (o: Overrides): string {
  return qualify([issue(1, o)])[0]?.reason ?? "none"
}

describe('which issues the poller starts', () => {
  it('starts an issue that passes every check', () => {
    expect(qualify([issue(1)])).toEqual([{ number: 1, title: 'Issue 1', qualifies: true, reason: 'ok' }])
  })

  it('accepts an issue joeyday edited', () => {
    expect(reasonFor({ editor: 'joeyday' })).toBe('ok')
  })

  it('skips an issue that lacks ready', () => {
    expect(reasonFor({ labels: ['agent-ready'] })).toBe('not ready')
  })

  it('skips needs-design and in-progress issues', () => {
    expect(reasonFor({ labels: ['agent-ready', 'ready', 'needs-design'] })).toBe('needs-design')
    expect(reasonFor({ labels: ['agent-ready', 'ready', 'in-progress'] })).toBe('already in-progress')
  })

  it('skips an issue with an open blocker but not one whose blockers are closed', () => {
    expect(reasonFor({ blockers: [{ number: 5, state: 'CLOSED' }, { number: 6, state: 'OPEN' }] })).toBe('open blockers')
    expect(reasonFor({ blockers: [{ number: 5, state: 'CLOSED' }] })).toBe('ok')
  })

  it('goes by the most recent agent-ready label event', () => {
    expect(reasonFor({ labeledBy: [['agent-ready', 'joeyday'], ['agent-ready', 'mallory']] })).toMatch(/not added by/)
    expect(reasonFor({ labeledBy: [['agent-ready', 'mallory'], ['agent-ready', 'joeyday']] })).toBe('ok')
    expect(reasonFor({ labeledBy: [['agent-ready', 'joeyday'], ['ready', 'mallory']] })).toBe('ok')
  })

  it('skips an issue with no agent-ready label event on record', () => {
    expect(reasonFor({ labeledBy: [] })).toMatch(/not added by/)
  })

  it('skips a body someone else wrote or last edited, or a deleted author', () => {
    expect(reasonFor({ author: 'mallory' })).toMatch(/not written by/)
    expect(reasonFor({ author: null })).toMatch(/not written by/)
    expect(reasonFor({ editor: 'mallory' })).toMatch(/edited by someone else/)
  })
})

describe('poll.sh with GitHub and T3 faked', () => {
  function run (args: string[], issues: object[], t3Fails = false): { stdout: string, calls: string[], log: string } {
    const dir = mkdtempSync(join(tmpdir(), 'poller-'))
    const calls = join(dir, 'calls.txt')
    const response = JSON.stringify({ data: { repository: { issues: { nodes: issues } } } })
    writeFileSync(join(dir, 'response.json'), response)
    writeFileSync(join(dir, 'gh'), `#!/bin/bash\necho "gh $*" >> "${calls}"\n[[ $1 == api ]] && cat "${dir}/response.json"\nexit 0\n`)
    writeFileSync(join(dir, 't3'), `#!/bin/bash\necho "t3 $*" >> "${calls}"\n${t3Fails ? 'echo down >&2; exit 1' : 'echo thread-123'}\n`)
    chmodSync(join(dir, 'gh'), 0o755)
    chmodSync(join(dir, 't3'), 0o755)
    const logFile = join(dir, 'poll.log')
    const result = spawnSync(join(skill, 'poll.sh'), args, {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, ALGOPEDIA_POLL_LOG: logFile, TMPDIR: dir },
      encoding: 'utf8'
    })
    const read = (file: string): string => { try { return readFileSync(file, 'utf8') } catch { return '' } }
    return { stdout: result.stdout, calls: read(calls).split('\n').filter(l => l !== ''), log: read(logFile) }
  }

  const issues = [issue(1), issue(2, { labels: ['agent-ready'] })]

  it('on a dry run, reports what it would start and changes nothing', () => {
    const { stdout, calls } = run(['--dry-run'], issues)
    expect(stdout).toContain('would start #1')
    expect(stdout).toContain('skipped #2: not ready')
    expect(calls.filter(c => c.startsWith('t3') || c.includes('issue edit'))).toEqual([])
  })

  it('starts a thread, then swaps the labels', () => {
    const { calls, log } = run([], issues)
    const t3 = calls.findIndex(c => c.startsWith('t3 thread start'))
    const edit = calls.findIndex(c => c.includes('issue edit 1'))
    expect(t3).toBeGreaterThanOrEqual(0)
    expect(edit).toBeGreaterThan(t3)
    expect(calls[t3]).toContain('--provider claudeAgent --model claude-opus-5-5 --option effort=high --title Implement #1: Issue 1')
    expect(calls.some(c => c.includes('--add-label in-progress'))).toBe(true)
    expect(calls.some(c => c.includes('--remove-label agent-ready'))).toBe(true)
    expect(calls.filter(c => c.includes('issue edit 2'))).toEqual([])
    expect(log).toContain('run done: saw 2, skipped 1, started 1')
  })

  it('leaves the labels alone when the thread will not start', () => {
    const { calls, log } = run([], issues, true)
    expect(calls.some(c => c.includes('issue edit'))).toBe(false)
    expect(log).toContain('could not start a thread for #1')
  })

  it('starts one thread for each qualifying issue', () => {
    const { calls } = run([], [issue(1), issue(3)])
    expect(calls.filter(c => c.startsWith('t3 thread start'))).toHaveLength(2)
  })
})
