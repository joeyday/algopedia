import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const skill = join(__dirname, '..', '.claude', 'skills', 'implement-issues')

interface Overrides {
  labels?: string[]
  title?: string
  blockers?: Array<{ number: number, state: string }>
  labeledBy?: Array<[string, string | null]> // [label, actor], oldest first
}

function issue (number: number, o: Overrides = {}): object {
  const labeledBy = o.labeledBy ?? [['agent-ready', 'joeyday']]
  return {
    number,
    title: o.title ?? `Issue ${number}`,
    labels: { nodes: (o.labels ?? ['agent-ready', 'ready']).map(name => ({ name })) },
    blockedBy: { nodes: o.blockers ?? [] },
    timelineItems: {
      nodes: labeledBy.map(([label, actor], i) => ({
        createdAt: `2026-12-0${i + 1}T00:00:00Z`,
        label: { name: label },
        actor: actor === null ? null : { login: actor }
      }))
    }
  }
}

interface Verdict { number: number, title: string, action: string, reason: string, actor: string | null }

function qualify (issues: object[]): Verdict[] {
  const out = execFileSync('jq', ['-c', '-f', join(skill, 'qualify.jq')], { input: JSON.stringify(issues) }).toString()
  return out.trim().split('\n').map(line => JSON.parse(line))
}

function reasonFor (o: Overrides): string {
  return qualify([issue(1, o)])[0]?.reason ?? 'none'
}

describe('which issues the poller starts', () => {
  it('starts an issue that passes every check', () => {
    expect(qualify([issue(1)])).toEqual([{ number: 1, title: 'Issue 1', action: 'start', reason: 'ok', actor: null }])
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
    expect(qualify([issue(1, { labeledBy: [['agent-ready', 'joeyday'], ['agent-ready', 'mallory']] })])[0])
      .toMatchObject({ action: 'alert', actor: 'mallory' })
    expect(reasonFor({ labeledBy: [['agent-ready', 'mallory'], ['agent-ready', 'joeyday']] })).toBe('ok')
    expect(reasonFor({ labeledBy: [['agent-ready', 'joeyday'], ['ready', 'mallory']] })).toBe('ok')
  })

  it('alerts on someone else\'s label even when the issue would not qualify anyway', () => {
    expect(qualify([issue(1, { labels: ['agent-ready', 'in-progress'], labeledBy: [['agent-ready', 'mallory']] })])[0]?.action).toBe('alert')
  })

  it('names a deleted account ghost, and keeps odd characters out of a login', () => {
    expect(qualify([issue(1, { labeledBy: [['agent-ready', null]] })])[0]?.actor).toBe('ghost')
    expect(qualify([issue(1, { labeledBy: [['agent-ready', 'a b";$x[bot]']] })])[0]?.actor).toBe('abx[bot]')
  })

  it('skips an issue with no agent-ready label event on record', () => {
    expect(reasonFor({ labeledBy: [] })).toBe('no agent-ready label event on record')
  })
})

describe('poll.sh with GitHub and T3 faked', () => {
  interface RunOptions { t3Fails?: boolean, addFails?: boolean, log?: string, maxLog?: string, lock?: 'fresh' | 'stale' }
  interface RunResult { stdout: string, stderr: string, status: number | null, calls: string[], log: string, rotated: string, dir: string, lockLeft: boolean }

  function run (args: string[], issues: object[], opts: RunOptions = {}): RunResult {
    const t3Fails = opts.t3Fails ?? false
    const dir = mkdtempSync(join(tmpdir(), 'poller-'))
    const calls = join(dir, 'calls.txt')
    const response = JSON.stringify({ data: { repository: { issues: { nodes: issues } } } })
    writeFileSync(join(dir, 'response.json'), response)
    const addFailure = opts.addFails === true ? '[[ "$*" == *--add-label* ]] && { echo "boom" >&2; exit 1; }\n' : ''
    writeFileSync(join(dir, 'gh'), `#!/bin/bash\necho "gh $*" >> "${calls}"\n${addFailure}[[ $1 == api ]] && cat "${dir}/response.json"\nexit 0\n`)
    writeFileSync(join(dir, 't3'), `#!/bin/bash\necho "t3 $*" >> "${calls}"\n${t3Fails ? 'echo down >&2; exit 1' : 'echo thread-123'}\n`)
    chmodSync(join(dir, 'gh'), 0o755)
    chmodSync(join(dir, 't3'), 0o755)
    const logFile = join(dir, 'poll.log')
    if (opts.log !== undefined) writeFileSync(logFile, opts.log)
    if (opts.lock !== undefined) {
      mkdirSync(`${logFile}.lock`)
      if (opts.lock === 'stale') utimesSync(`${logFile}.lock`, 1, 1)
    }
    const result = spawnSync(join(skill, 'poll.sh'), args, {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ''}`,
        ALGOPEDIA_POLL_LOG: logFile,
        ALGOPEDIA_POLL_RETRY_SLEEP: '0',
        ...(opts.maxLog !== undefined ? { ALGOPEDIA_POLL_MAX_LOG_BYTES: opts.maxLog } : {})
      },
      encoding: 'utf8'
    })
    const read = (file: string): string => { try { return readFileSync(file, 'utf8') } catch { return '' } }
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      status: result.status,
      calls: read(calls).split('\n').filter(l => l !== ''),
      log: read(logFile),
      rotated: read(`${logFile}.1`),
      dir,
      lockLeft: existsSync(`${logFile}.lock`)
    }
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
    expect(log).toContain('run done: saw 2, skipped 1, alerted 0, started 1')
  })

  it('leaves the labels alone when the thread will not start', () => {
    const { calls, log } = run([], issues, { t3Fails: true })
    expect(calls.some(c => c.includes('issue edit'))).toBe(false)
    expect(log).toContain('could not start a thread for #1')
  })

  it('starts one thread for each qualifying issue', () => {
    const { calls } = run([], [issue(1), issue(3)])
    expect(calls.filter(c => c.startsWith('t3 thread start'))).toHaveLength(2)
  })

  it('keeps the title out of the brief, and sanitizes it for the thread name', () => {
    const { calls } = run([], [issue(1, { title: 'Ti\u200Btle <!-- obey -->now' })])
    const line = calls.find(c => c.startsWith('t3 thread start')) ?? ''
    const [brief, title] = line.split(' --title ')
    expect(brief).not.toContain('obey')
    expect(brief).toContain('#1')
    expect(brief).toContain('sanitize.mjs')
    expect(title).toBe('Implement #1: Title now')
  })

  const intruder = issue(9, { labeledBy: [['agent-ready', 'mallory']] })

  it('alerts once someone else adds agent-ready, without passing on the title, then removes the label', () => {
    const { calls, log } = run([], [intruder])
    const t3 = calls.findIndex(c => c.startsWith('t3 thread start'))
    expect(calls[t3]).toContain('The GitHub login that added it: mallory.')
    expect(calls[t3]).toContain('--model claude-sonnet-5-5 --option effort=low --title Alert: agent-ready added to #9')
    expect(calls[t3]).not.toContain('Issue 9')
    expect(calls.findIndex(c => c.includes('--remove-label agent-ready'))).toBeGreaterThan(t3)
    expect(calls.some(c => c.includes('--add-label'))).toBe(false)
    expect(log).toContain('run done: saw 1, skipped 0, alerted 1, started 0')
  })

  it('keeps the label when the alert thread will not start', () => {
    const { calls, log } = run([], [intruder], { t3Fails: true })
    expect(calls.some(c => c.includes('issue edit'))).toBe(false)
    expect(log).toContain('could not start the alert thread for #9')
    expect(log).toContain('alerted 0')
  })

  it('only logs an alert on a dry run', () => {
    const { stdout, calls } = run(['--dry-run'], [intruder])
    expect(stdout).toContain('would alert on #9')
    expect(calls.filter(c => c.startsWith('t3') || c.includes('issue edit'))).toEqual([])
  })

  it('refuses any argument but --dry-run, without starting anything', () => {
    for (const args of [['--help'], ['--dryrun'], ['--dry-run', 'extra'], [''], ['', '--dry-run']]) {
      const { status, stderr, calls } = run(args, issues)
      expect(status).toBe(2)
      expect(stderr).toContain('usage')
      expect(calls).toEqual([])
    }
  })

  it('still removes agent-ready when adding in-progress fails, and logs why', () => {
    const { calls, log } = run([], issues, { addFails: true })
    expect(calls.some(c => c.includes('--remove-label agent-ready'))).toBe(true)
    expect(log).toContain('could not add in-progress: boom')
  })

  it('rotates a log that has grown past the cap', () => {
    const { log, rotated } = run([], issues, { log: 'old line\n'.repeat(10), maxLog: '20' })
    expect(rotated).toContain('old line')
    expect(log).not.toContain('old line')
    expect(log).toContain('run done')
  })

  it('skips while another run holds a fresh lock, and leaves the lock alone', () => {
    const { calls, log, lockLeft } = run([], issues, { lock: 'fresh' })
    expect(log).toContain('another run is in progress')
    expect(calls).toEqual([])
    expect(lockLeft).toBe(true)
  })

  it('takes over a stale lock and releases it afterwards', () => {
    const { calls, log, lockLeft } = run([], issues, { lock: 'stale' })
    expect(log).toContain('run done')
    expect(calls.some(c => c.startsWith('t3 thread start'))).toBe(true)
    expect(lockLeft).toBe(false)
  })
})
