import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..')
const guard = join(root, '.claude', 'hooks', 'read-guard.mjs')

function run (payload: object, args: string[] = []): string {
  return execFileSync('node', [guard, ...args], { input: JSON.stringify(payload), encoding: 'utf8' })
}

const bash = (command: string): object => ({ tool_name: 'Bash', tool_input: { command } })
const denied = (payload: object): boolean => run(payload).includes('"permissionDecision":"deny"')

const deniedCommands = [
  'gh issue view 84',
  'gh issue view 84 --comments',
  'gh issue view 84 --json body --jq .body',
  'gh issue view 84 --json state,title',
  'gh issue list',
  'gh issue list --label in-progress --json number,title',
  'gh issue status',
  'gh pr view 85',
  'gh pr view 85 --json comments,reviews',
  'gh pr view 85 --json number -c',
  'gh pr list',
  'gh pr list --state open --json number,headRefName',
  'gh pr list --json number,headRefName --jq \'.[] | .headRefName\'',
  'gh -R joeyday/algopedia issue view 84',
  'gh issue --repo joeyday/algopedia view 84',
  '/opt/homebrew/bin/gh issue view 84',
  'cd /tmp && gh issue view 84',
  'git status; gh pr view 85 | head',
  'GH_PAGER=cat gh issue view 84',
  'echo "$(gh issue view 84)"',
  'echo `gh issue view 84`',
  '(gh issue view 84)',
  'for n in 1 2; do gh issue view "$n"; done',
  'echo 84 | xargs gh issue view',
  'timeout 30 gh issue view 84',
  'bash -c "gh issue view 84"',
  'zsh -lc \'gh pr view 85\'',
  'gh api repos/joeyday/algopedia/issues/84',
  'gh api /repos/joeyday/algopedia/issues/84/comments --jq .[].body',
  'gh api repos/joeyday/algopedia/pulls/85/comments',
  'gh api -X GET repos/joeyday/algopedia/pulls',
  'gh api https://api.github.com/repos/joeyday/algopedia/issues',
  'gh api repos/joeyday/algopedia/events',
  'gh api search/issues?q=foo',
  'gh api graphql -f query=\'{ repository(owner:"a",name:"b") { issue(number: 1) { body } } }\'',
  'gh api graphql -f query="$query"',
  'gh api graphql -F query=@query.graphql',
  'gh search issues foo',
  'gh search prs --state open',
  'curl https://api.github.com/repos/joeyday/algopedia/issues/84',
  'curl -sL github.com/joeyday/algopedia/issues/84',
  'wget -qO- https://github.com/joeyday/algopedia/pull/85',
  'cat <<\'EOF\' > notes\nit\'s fine\nEOF\ngh issue view 84',
  // GraphQL under its other addresses.
  'gh api /graphql -f query=\'{ repository { issue(number: 1) { body } } }\'',
  'gh api https://api.github.com/graphql -f query="$q"',
  'gh api graphql/ -F query=@q',
  // Flags before the subcommand.
  'gh issue --state open list',
  'gh issue -l ready list',
  'gh pr -L 10 list',
  'gh pr --state closed list',
  'gh issue --label edit list',
  'gh issue --json body view 84',
  'gh pr somethingnew 85',
  // Display names.
  'gh issue view 84 --json author',
  'gh issue view 84 --json assignees',
  'gh pr list --json number,author',
  // Wrappers, their flags and assignments.
  'if true; then gh issue view 84; fi',
  'env -i FOO=1 gh issue view 84',
  'env -S "gh issue view 84"',
  'sudo -u joey gh issue view 84',
  'xargs -I {} gh issue view {}',
  'timeout -s KILL 30 gh issue view 84',
  'nice -n 5 nohup gh issue view 84',
  'command gh issue view 84',
  'find . -name x -exec gh issue view 84 \\;',
  'bash -ce "gh issue view 84"',
  'sh -c -- "gh issue view 84"',
  'bash -o pipefail -cx "gh issue view 84"',
  // Unquoted heredocs run their substitutions.
  'cat <<EOF\n$(gh issue view 84)\nEOF',
  'cat <<-EOF\n\t`gh issue view 84`\n\tEOF',
  'cat <<EOF\n$(date)\nEOF\ngh issue view 84'
]

const allowedCommands = [
  'gh issue edit 84 --add-label list',
  'gh pr create --title status --body hi',
  'gh issue comment 84 --body view',
  'gh pr checkout 85 --branch view',
  'gh -R joeyday/algopedia issue edit 84 --add-label list',
  'gh issue -R joeyday/algopedia comment 84 --body list',
  'gh pr --repo=joeyday/algopedia comment 85 --body status',
  'if true; then echo gh issue view 84; fi',
  'env FOO=1 echo gh issue view 84',
  'xargs -I {} echo gh issue view {}',
  'find . -name gh',
  'command -v gh',
  'cat <<\'EOF\'\n$(gh issue view 84)\nEOF',
  'cat <<EOF\n\\$(gh issue view 84)\nEOF',
  'cat <<EOF\ngh issue view 84\nEOF',
  'bash -c "ls" -- gh',
  'gh pr --repo joeyday/algopedia checks 85',
  'gh issue develop 84',
  'gh pr',
  'node .claude/skills/implement-issues/sanitize.mjs issue 84',
  'node .claude/skills/implement-issues/sanitize.mjs pr 85 && node .claude/skills/implement-issues/sanitize.mjs check 84',
  '.claude/skills/implement-issues/poll.sh --dry-run',
  '.claude/skills/implement-issues/sweep.sh --dry-run',
  'gh issue view 84 --json state,labels',
  'gh issue view 84 --json number --jq .number',
  'gh pr view 85 --json state,headRefOid,statusCheckRollup',
  'gh pr list --state open --json number',
  'gh pr list --state open --limit 200 --json number,headRefName --jq \'.[] | select(.headRefName | startswith("issue-84-")) | .number\'',
  'gh pr checks 85',
  'gh pr diff 85',
  'gh pr checkout 85 --detach',
  'gh pr create --title t --body "see gh issue view 84"',
  'gh pr comment 85 --body-file report.md',
  'gh issue edit 84 --remove-label in-progress',
  'gh issue comment 84 --body done',
  'gh issue create --title "x" --body "$(cat <<\'EOF\'\nRun `gh issue view 1`, it\'s blocked.\ngh issue view 2\nEOF\n)"',
  'gh api repos/joeyday/algopedia/issues/84/labels',
  'gh api repos/joeyday/algopedia/commits/abc/check-runs',
  'gh api graphql -f query=\'{ rateLimit { remaining } }\'',
  'gh run view 123 --log-failed',
  'git commit -m "Stop using gh issue view"',
  'grep -rn "gh issue view" .claude',
  'echo gh issue view 84',
  'ls # gh issue view 84',
  'curl https://docs.github.com/en/rest',
  'curl http://localhost:4321/',
  'npm run lint && npm test'
]

describe('the read guard on shell commands', () => {
  it.each(deniedCommands)('denies %s', command => {
    expect(denied(bash(command))).toBe(true)
  })

  it.each(allowedCommands)('allows %s', command => {
    expect(run(bash(command))).toBe('')
  })

  it('names the sanitizer in the denial', () => {
    expect(run(bash('gh issue view 84'))).toContain('sanitize.mjs issue N')
  })
})

describe('the read guard on other tools', () => {
  const call = (name: string, input: object): object => ({ tool_name: name, tool_input: input })

  it.each<[string, object, boolean]>([
    ['WebFetch', { url: 'https://github.com/joeyday/algopedia/issues/84' }, true],
    ['WebFetch', { url: 'https://api.github.com/repos/joeyday/algopedia/issues' }, true],
    ['WebFetch', { url: 'https://docs.github.com/en' }, false],
    ['WebFetch', { url: 'https://example.com/?u=github.community' }, false],
    ['mcp__t3-code__read_issue', { number: 84 }, true],
    ['mcp__t3-code__list_issues', {}, true],
    ['mcp__t3-code__pull_request_read', {}, true],
    ['mcp__t3-code__pull_request_read', { sections: [] }, true],
    ['mcp__t3-code__pull_request_read', { sections: ['checks', 'conversation'] }, true],
    ['mcp__t3-code__pull_request_read', { sections: ['summary'] }, true],
    ['mcp__t3-code__pull_request_read', { sections: ['checks', 'diff'] }, false],
    ['mcp__t3-code__pull_request_create', { title: 't', body: 'b' }, false],
    ['mcp__t3-code__pull_request_list', {}, true],
    ['mcp__t3-code__read_pull_request_guide', { number: 85 }, true],
    ['mcp__t3-code__html_preview', { html: '<p>chart</p>' }, false],
    ['mcp__t3-code__html_render', { title: 't', height: 100, path: '/tmp/a.html' }, false],
    ['mcp__t3-code__html_preview', { html: '<iframe src="https://github.com/x/y/issues/1"></iframe>' }, true],
    ['mcp__t3-code__html_preview', { html: '<script src="//api.github.com"></script>' }, true],
    ['mcp__t3-code__html_render', { path: 'https://raw.githubusercontent.com/x/y' }, true],
    ['mcp__t3-code__html_preview', {}, true],
    ['mcp__t3-code__html_preview', { html: 7 }, true],
    ['mcp__t3-code__list_thread_issues', {}, true],
    ['mcp__t3-code__list_thread_pull_requests', {}, true],
    ['mcp__t3-code__preview_open', { url: 'https://github.com/joeyday/algopedia/issues/84' }, true],
    ['mcp__t3-code__preview_open', { url: 'github.com/joeyday' }, true],
    ['mcp__t3-code__preview_open', {}, false],
    ['mcp__t3-code__preview_open', { url: 'http://localhost:4321' }, false],
    ['mcp__t3-code__preview_navigate', { target: { kind: 'url', url: 'https://github.com/x' } }, true],
    ['mcp__t3-code__preview_navigate', { target: { kind: 'environment-port', port: 4321 } }, false],
    ['mcp__t3-code__preview_navigate', { url: 7 }, true],
    ['Monitor', { command: 'gh issue view 84' }, true],
    ['Monitor', { command: 'tail -f x' }, false],
    ['Monitor', { ws: { url: 'wss://example.com' } }, false],
    ['Monitor', {}, true],
    ['Bash', {}, true],
    ['Bash', { cmd: 'gh issue view 84' }, true],
    ['Bash', { command: 7 }, true],
    ['WebFetch', {}, true]
  ])('%s %j denied: %s', (name, input, expected) => {
    expect(denied(call(name, input))).toBe(expected)
  })

  it.each([
    'not json', 'null', '{}', '[]', '"Bash"', '{"tool_name":""}', '{"tool_name":"Bash"}',
    '{"tool_name":"Bash","tool_input":null}', '{"tool_name":"Bash","tool_input":[]}'
  ])('denies what it cannot check: %s', input => {
    expect(execFileSync('node', [guard], { input, encoding: 'utf8' })).toContain('"deny"')
  })
})

describe('the read guard under Antigravity', () => {
  const decide = (name: string, args: object): string =>
    JSON.parse(run({ toolCall: { name, args } }, ['--antigravity'])).decision

  it.each<[string, object, string]>([
    ['run_command', { CommandLine: 'gh issue view 84' }, 'deny'],
    ['run_command', { CommandLine: 'ls' }, 'ask'],
    ['read_url_content', { Url: 'https://github.com/joeyday/algopedia/issues/84' }, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'read_issue', Arguments: { number: 84 } }, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'pull_request_read', Arguments: '{"sections":["diff"]}' }, 'ask'],
    ['mcp_t3-code_list_issues', {}, 'deny'],
    ['mcp_t3-code_read_issue', { key: '84' }, 'deny'],
    ['view_file', { AbsolutePath: '/tmp/x' }, 'ask'],
    ['run_command', {}, 'deny'],
    ['run_command', { Command: 'ls' }, 'deny'],
    ['manage_task', { Action: 'send_input', Input: 'gh issue view 84\n', TaskId: 't' }, 'deny'],
    ['manage_task', { Action: 'send_input', TaskId: 't' }, 'deny'],
    ['manage_task', { Action: 'status', TaskId: 't' }, 'ask'],
    ['manage_task', {}, 'deny'],
    ['send_command_input', { Input: 'ls\n' }, 'ask'],
    ['send_command_input', { Input: 'gh issue view 84\n' }, 'deny'],
    ['send_command_input', { input: 'gh issue view 84' }, 'deny'],
    ['send_command_input', {}, 'deny'],
    ['read_url_content', {}, 'deny'],
    ['mcp_t3-code_pull_request_list', {}, 'deny'],
    ['mcp_t3-code_list_thread_issues', {}, 'deny'],
    ['mcp_t3-code_preview_open', { url: 'https://github.com/joeyday/algopedia/pull/85' }, 'deny'],
    ['mcp_t3-code_preview_navigate', { target: { kind: 'url', url: 'github.com/x' } }, 'deny'],
    ['mcp_t3-code_preview_navigate', { url: 'http://localhost:4321' }, 'ask'],
    ['call_mcp_tool', {}, 'deny'],
    ['run_workflow', { Script: 'print(1)' }, 'deny'],
    ['run_workflow', { ScriptPath: '/tmp/x.py' }, 'deny'],
    ['mcp_t3-code_read_pull_request_guide', {}, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'read_pull_request_guide', Arguments: {} }, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'preview_open', Arguments: { url: 'https://github.com/x' } }, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'html_preview', Arguments: { html: '<img src="https://github.com/x.png">' } }, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'task_status', Arguments: {} }, 'ask'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'task_status' }, 'deny'],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'task_status', Arguments: 'nonsense' }, 'deny'],
    ['call_mcp_tool', { ToolName: 'task_status', Arguments: {} }, 'deny']
  ])('%s %j: %s', (name, args, expected) => {
    expect(decide(name, args)).toBe(expected)
  })

  it.each(['{}', 'null', '{"toolCall":{}}', '{"toolCall":{"name":"run_command"}}'])('denies what it cannot check: %s', input => {
    const out = execFileSync('node', [guard, '--antigravity'], { input, encoding: 'utf8' })
    expect(JSON.parse(out).decision).toBe('deny')
  })

  it('has both hook files match every tool it denies', () => {
    const claude = new RegExp(`^(?:${JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')).hooks.PreToolUse[0].matcher})$`)
    const agy = new RegExp(`^(?:${JSON.parse(readFileSync(join(root, '.agents', 'hooks.json'), 'utf8'))['read-guard'].PreToolUse[0].matcher})$`)
    for (const tool of ['read_issue', 'list_issues', 'list_thread_issues', 'list_thread_pull_requests',
      'pull_request_list', 'read_pull_request_guide', 'pull_request_read', 'preview_open', 'preview_navigate',
      'html_preview', 'html_render']) {
      expect(claude.test(`mcp__t3-code__${tool}`)).toBe(true)
      expect(agy.test(`mcp_t3-code_${tool}`)).toBe(true)
    }
  })

  it('has the Antigravity hook match its file readers', () => {
    const { matcher } = JSON.parse(readFileSync(join(root, '.agents', 'hooks.json'), 'utf8'))['read-guard'].PreToolUse[0]
    for (const tool of ['read_file', 'read_resource', 'view_file', 'list_dir', 'mcp_t3-code_html_preview', 'mcp_t3-code_html_render']) {
      expect(new RegExp(`^(?:${matcher})$`).test(tool)).toBe(true)
    }
  })

  it('is wired into both hook files', () => {
    expect(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')).toContain('read-guard.mjs')
    expect(readFileSync(join(root, '.agents', 'hooks.json'), 'utf8')).toContain('read-guard.mjs --antigravity')
  })
})

describe('the credential fence', () => {
  interface Thread { parentThreadId: string | null, createdBy?: string }
  const threads: Record<string, Thread> = {
    mine: { parentThreadId: null, createdBy: 'user' },
    poller: { parentThreadId: null, createdBy: 'agent' },
    mineChild: { parentThreadId: 'mine', createdBy: 'agent' },
    mineGrandchild: { parentThreadId: 'mineChild', createdBy: 'agent' },
    pollerChild: { parentThreadId: 'poller', createdBy: 'agent' },
    odd: { parentThreadId: null, createdBy: 'someone' },
    unsaid: { parentThreadId: null },
    loop: { parentThreadId: 'loop2', createdBy: 'user' },
    loop2: { parentThreadId: 'loop', createdBy: 'user' },
    orphan: { parentThreadId: 'gone', createdBy: 'user' },
    ...Object.fromEntries(Array.from({ length: 20 }, (_, i): [string, Thread] =>
      [`deep${i}`, { parentThreadId: i === 19 ? 'mine' : `deep${i + 1}`, createdBy: 'agent' }]))
  }

  // A stand-in for `t3 thread show`, which also records that it was asked.
  const dir = mkdtempSync(join(tmpdir(), 'fence-'))
  const calls = join(dir, 'calls')
  writeFileSync(join(dir, 't3'), `#!/usr/bin/env node
const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(calls)}, 'asked\\n')
const thread = ${JSON.stringify(threads)}[process.argv[4]]
if (thread === undefined) process.exit(1)
console.log(JSON.stringify({ thread }))
`)
  chmodSync(join(dir, 't3'), 0o755)

  function judge (payload: object, thread: string | undefined, args: string[] = [], t3 = join(dir, 't3')): string {
    const env: NodeJS.ProcessEnv = { ...process.env, ALGOPEDIA_T3: t3 }
    delete env['T3CODE_THREAD_ID']
    if (thread !== undefined) env['T3CODE_THREAD_ID'] = thread
    return execFileSync('node', [guard, ...args], { input: JSON.stringify(payload), encoding: 'utf8', env })
  }

  const fenced = [
    'op whoami',
    'op read "op://vault/item/field"',
    '~/.local/bin/op whoami',
    '/opt/homebrew/bin/op vault list',
    'env FOO=1 op whoami',
    'echo x | xargs op read',
    'bash -c "op whoami"',
    'security find-generic-password -s op-service-account-token -w',
    '/usr/bin/security list-keychains',
    'cat ~/Library/Keychains/login.keychain-db',
    'ls "$HOME/Library/Keychains"',
    'cp /Users/joeyday/Library/Keychains/login.keychain-db /tmp/x',
    'wc -c < ~/Library/Keychains/login.keychain-db',
    'gh auth token',
    'gh auth status --show-token',
    'gh auth status -t',
    'echo $OP_SERVICE_ACCOUNT_TOKEN',
    // eslint-disable-next-line no-template-curly-in-string -- shell, not a template
    'echo "${OP_SERVICE_ACCOUNT_TOKEN}"',
    'X=$OP_SERVICE_ACCOUNT_TOKEN',
    'cat <<EOF\n$OP_SERVICE_ACCOUNT_TOKEN\nEOF',
    'env',
    'env | grep OP',
    'env > /tmp/env.txt',
    'env -0 2>/dev/null',
    'printenv',
    'printenv OP_SERVICE_ACCOUNT_TOKEN',
    'set',
    'set | grep TOKEN',
    'export',
    'export -p',
    'declare -p',
    'declare -x',
    'typeset -p PATH',
    'ps eww',
    'ps auxe',
    'ps -E -p 1',
    'typeset OP_SERVICE_ACCOUNT_TOKEN',
    'declare OP_SERVICE_ACCOUNT_TOKEN',
    'typeset -- OP_SERVICE_ACCOUNT_TOKEN',
    "typeset -m '*OP*'",
    "declare -m 'OP_*'",
    'declare -Ap',
    'typeset -xp',
    'zsh -c "typeset OP_SERVICE_ACCOUNT_TOKEN"',
    'local OP_SERVICE_ACCOUNT_TOKEN',
    'local',
    'local -p',
    'local -x',
    'local -r',
    'local -P x',
    'zsh -c "local"',
    'gh auth git-credential get',
    'echo protocol=https | git credential fill',
    'git -C /tmp -c a=b credential approve',
    'git credential-osxkeychain get',
    'git-credential-osxkeychain get',
    '/opt/homebrew/bin/git-credential-manager get',
    'echo "$(op whoami)"'
  ]

  const open = [
    // Automated threads keep their GitHub access.
    'git push -u origin HEAD',
    'git push --force-with-lease',
    'git fetch origin',
    'gh pr create --title t --body-file f',
    'gh pr edit 1 --add-label x',
    'gh issue edit 1 --remove-label in-progress',
    'gh pr comment 1 --body-file f',
    'env FOO=1 npm test',
    'FOO=1 env BAR=2 node x.js',
    'set -euo pipefail',
    'set -- a b',
    'export PATH="$PATH:/x"',
    'declare -a list',
    'declare -f name',
    'typeset -r CONST=1',
    'typeset CONST=1',
    'typeset -a one two',
    'local out',
    'local x=1',
    'local -f',
    'git push',
    'git fetch',
    'git config --get credential.helper',
    'git log --grep credential',
    'git help credential',
    'ps -ef',
    'ps aux',
    'ps -o pid,etime -p 1',
    'ps -axo pid,command',
    'gh auth status',
    'git commit -m "Stop reading Library/Keychains and op read"',
    'command -v op',
    'ls ~/Library/Logs',
    'npm run lint 2>&1',
    'echo "$HOME" \'op\''
  ]

  it.each(fenced)('denies in an automated thread, and allows in one Joey started: %s', command => {
    expect(judge(bash(command), 'poller')).toContain('"permissionDecision":"deny"')
    expect(judge(bash(command), 'poller')).toContain('needs Joey')
    expect(judge(bash(command), 'mine')).toBe('')
  })

  it.each(open)('leaves alone in an automated thread: %s', command => {
    writeFileSync(calls, '')
    expect(judge(bash(command), 'poller')).toBe('')
    // T3 is only asked about commands that reach for secrets.
    expect(readFileSync(calls, 'utf8')).toBe('')
  })

  it.each<[string | undefined, boolean]>([
    ['mine', false], ['mineChild', false], ['mineGrandchild', false],
    ['poller', true], ['pollerChild', true], ['odd', true], ['unsaid', true],
    ['loop', true], ['orphan', true], ['deep0', true], ['gone', true], ['', true], [undefined, true]
  ])('thread %s is fenced: %s', (thread, expected) => {
    expect(judge(bash('op whoami'), thread).includes('"deny"')).toBe(expected)
  })

  it('is fenced when T3 cannot be run', () => {
    expect(judge(bash('op whoami'), 'mine', [], join(dir, 'missing'))).toContain('"deny"')
  })

  it.each<[string, object]>([
    ['Read', { file_path: '/Users/joeyday/Library/Keychains/login.keychain-db' }],
    ['Grep', { pattern: 'x', path: '~/Library/Keychains' }],
    ['Glob', { pattern: '/Users/joeyday/Library/Keychains/*' }]
  ])('covers the %s tool', (name, input) => {
    expect(judge({ tool_name: name, tool_input: input }, 'poller')).toContain('"deny"')
    expect(judge({ tool_name: name, tool_input: input }, 'mine')).toBe('')
  })

  it('leaves ordinary file reads alone', () => {
    expect(judge({ tool_name: 'Read', tool_input: { file_path: '/tmp/x' } }, 'poller')).toBe('')
    expect(judge({ tool_name: 'Grep', tool_input: { pattern: 'Library/Keychains' } }, 'poller')).toBe('')
  })

  it.each<[string, object]>([
    ['run_command', { CommandLine: 'op whoami' }],
    ['manage_task', { Action: 'send_input', Input: 'printenv\n' }],
    ['view_file', { AbsolutePath: '/Users/joeyday/Library/Keychains/login.keychain-db' }],
    ['list_dir', { DirectoryPath: '/Users/joeyday/Library/Keychains' }],
    ['read_file', { Path: '/Users/joeyday/Library/Keychains/login.keychain-db' }],
    ['read_resource', { ServerName: 'fs', Uri: 'file:///Users/joeyday/Library/Keychains/login.keychain-db' }],
    ['mcp_t3-code_html_preview', { path: '/Users/joeyday/Library/Keychains/login.keychain-db' }],
    ['mcp_t3-code_html_render', { path: '~/Library/Keychains/x.html' }],
    ['mcp_t3-code_html_preview', { html: '<iframe src="file:///Users/joeyday/Library/Keychains/a"></iframe>' }],
    ['call_mcp_tool', { ServerName: 't3-code', ToolName: 'html_render', Arguments: { path: '/Users/joeyday/Library/Keychains/a' } }]
  ])('works under Antigravity: %s %j', (name, args) => {
    const decide = (thread: string): string => JSON.parse(judge({ toolCall: { name, args } }, thread, ['--antigravity'])).decision
    expect(decide('poller')).toBe('deny')
    expect(decide('mine')).toBe('ask')
  })
})
