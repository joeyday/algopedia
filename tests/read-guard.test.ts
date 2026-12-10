import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
  'cat <<\'EOF\' > notes\nit\'s fine\nEOF\ngh issue view 84'
]

const allowedCommands = [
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
    ['mcp__t3-code__pull_request_create', { title: 't', body: 'b' }, false]
  ])('%s %j denied: %s', (name, input, expected) => {
    expect(denied(call(name, input))).toBe(expected)
  })

  it('denies what it cannot read', () => {
    expect(execFileSync('node', [guard], { input: 'not json', encoding: 'utf8' })).toContain('"deny"')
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
    ['view_file', { AbsolutePath: '/tmp/x' }, 'ask']
  ])('%s %j: %s', (name, args, expected) => {
    expect(decide(name, args)).toBe(expected)
  })

  it('is wired into both hook files', () => {
    expect(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')).toContain('read-guard.mjs')
    expect(readFileSync(join(root, '.agents', 'hooks.json'), 'utf8')).toContain('read-guard.mjs --antigravity')
  })
})
