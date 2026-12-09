import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const skill = join(__dirname, '..', '.claude', 'skills', 'implement-issues')

interface Overrides {
  labels?: string[]
  author?: string | null
  editor?: string | null
  edited?: boolean // defaults to true when there's an editor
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
    lastEditedAt: (o.edited ?? (o.editor !== undefined && o.editor !== null)) ? '2026-12-05T00:00:00Z' : null,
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
  return qualify([issue(1, o)])[0]?.reason ?? 'none'
}

describe('which issues the poller starts', () => {
  it('starts an issue that passes every check', () => {
    expect(qualify([issue(1)])).toEqual([{ number: 1, title: 'Issue 1', qualifies: true, reason: 'ok' }])
  })

  it('accepts an issue joeyday wrote and edited', () => {
    expect(reasonFor({ editor: 'joeyday' })).toBe('ok')
  })

  it('accepts a body written by someone else that joeyday edited last', () => {
    expect(reasonFor({ author: 'mallory', editor: 'joeyday' })).toBe('ok')
  })

  it('skips a body joeyday wrote that someone else edited last', () => {
    expect(reasonFor({ author: 'joeyday', editor: 'mallory' })).toMatch(/edited by someone else/)
  })

  it('skips an edited body whose editor account is gone', () => {
    expect(reasonFor({ author: 'joeyday', editor: null, edited: true })).toMatch(/edited by someone else/)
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
    expect(log).toContain('run done: saw 2, skipped 1, started 1')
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

  it('keeps the issue title out of the brief but in the thread title', () => {
    const { calls } = run([], issues)
    const line = calls.find(c => c.startsWith('t3 thread start')) ?? ''
    const [brief, title] = line.split(' --title ')
    expect(brief).not.toContain('Issue 1')
    expect(brief).toContain('#1')
    expect(title).toBe('Implement #1: Issue 1')
  })

  it('names the thread of an outsider-opened issue just Implement #N', () => {
    const outsider = issue(9, { author: 'mallory', editor: 'joeyday' })
    const { calls, log } = run([], [outsider])
    const line = calls.find(c => c.startsWith('t3 thread start')) ?? ''
    expect(line.endsWith(' --title Implement #9')).toBe(true)
    expect(line).not.toContain('Issue 9')
    expect(log).not.toContain('Issue 9')
    expect(qualify([outsider])[0]).toEqual({ number: 9, title: null, qualifies: true, reason: 'ok' })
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

describe('read-issue.sh', () => {
  function read (args: string[], nodes: object[]): { stdout: string, stderr: string, status: number | null } {
    const dir = mkdtempSync(join(tmpdir(), 'reader-'))
    const response = JSON.stringify({ data: { repository: { issue: nodes[0], issues: { nodes } } } })
    writeFileSync(join(dir, 'response.json'), response)
    writeFileSync(join(dir, 'gh'), `#!/bin/bash\ncat "${dir}/response.json"\n`)
    chmodSync(join(dir, 'gh'), 0o755)
    const result = spawnSync(join(skill, 'read-issue.sh'), args, {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` },
      encoding: 'utf8'
    })
    return { stdout: result.stdout, stderr: result.stderr, status: result.status }
  }

  const node = (o: Overrides & { body?: string }): object => ({ ...issue(7, o), state: 'OPEN', body: o.body ?? 'the body' })

  it('prints the title and body of an issue joeyday wrote', () => {
    const { stdout, status } = read(['7'], [node({})])
    expect(status).toBe(0)
    expect(JSON.parse(stdout)).toEqual({ number: 7, body: 'the body', title: 'Issue 7', state: 'OPEN', labels: ['agent-ready', 'ready'] })
  })

  it('prints the body but not the title when someone else opened it and joeyday edited it last', () => {
    const parsed = JSON.parse(read(['7'], [node({ author: 'mallory', editor: 'joeyday' })]).stdout)
    expect(parsed.body).toBe('the body')
    expect(parsed.title).toBeUndefined()
  })

  it('withholds the body, and exits 3, when someone else edited it last or the editor is gone', () => {
    for (const o of [{ editor: 'mallory' }, { editor: null, edited: true }, { author: 'mallory' }]) {
      const { stdout, status, stderr } = read(['7'], [node(o)])
      expect(status).toBe(3)
      expect(stdout).not.toContain('the body')
      expect(JSON.parse(stdout).untrusted).toBe(true)
      expect(stderr).toContain('Stop and report')
    }
  })

  it('lists in-progress issues with the same rules', () => {
    const { stdout } = read(['--in-progress'], [node({}), { ...node({ author: 'mallory', editor: 'joeyday' }), number: 8 }, { ...node({ editor: 'mallory' }), number: 9 }])
    const lines = stdout.replace(/\n\s*/g, '').replace(/}{/g, '}\n{').split('\n').map(l => JSON.parse(l))
    expect(lines).toEqual([
      { number: 7, body: 'the body', title: 'Issue 7' },
      { number: 8, body: 'the body' },
      { number: 9, untrusted: true }
    ])
  })

  it('refuses anything but a number or --in-progress', () => {
    expect(read(['abc'], []).status).toBe(2)
    expect(read([], []).status).toBe(2)
  })
})
