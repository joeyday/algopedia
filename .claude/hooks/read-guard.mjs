#!/usr/bin/env node
// PreToolUse hook: deny the common ways of reading GitHub issue and PR text
// other than the sanitizer. Claude Code runs it from .claude/settings.json,
// Antigravity (with --antigravity) from .agents/hooks.json. Commands that
// return no free text stay allowed.
//
// This catches what an agent would ordinarily reach for. It is not a sandbox:
// a command built to get around it can.
//
// Node built-ins only, so it works in a worktree that has no node_modules.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const sanitizer = 'node .claude/skills/implement-issues/sanitize.mjs'
const denial = what => `Blocked: ${what} would read GitHub issue or PR text that hasn't been sanitized. ` +
  `Use \`${sanitizer} issue N\`, \`pr N\`, \`list [--label L]\` or \`check N\` (state, labels, blockers, open PRs). ` +
  'If it can\'t find a module, run `npm ci` first.'

// `--json` fields that hold no text an outsider can write.
const safeFields = new Set(['additions', 'assignees', 'author', 'baseRefName', 'baseRefOid', 'changedFiles',
  'closed', 'closedAt', 'createdAt', 'deletions', 'headRefOid', 'id', 'isCrossRepository', 'isDraft', 'labels',
  'mergeStateStatus', 'mergeable', 'mergedAt', 'number', 'reviewDecision', 'state', 'statusCheckRollup',
  'updatedAt', 'url'])
// The open-PR check: reads branch names but prints only numbers.
const numbersOnly = /^\.\[\] \| select\(\.headRefName \| startswith\("[\w./-]*"\)\) \| \.number$/

// Split a shell script into simple commands, each a list of words with the
// quoting removed. Commands inside $( ), backticks and subshells are included.
function shellCommands (script) {
  const commands = []
  const heredocs = []
  let i = 0

  function parse (closer) {
    let words = []
    let word = null
    const add = text => { word = (word ?? '') + text }
    const endWord = () => { if (word !== null) words.push(word); word = null }
    const endCommand = () => { endWord(); if (words.length > 0) commands.push(words); words = [] }
    const skipHeredocs = () => {
      while (heredocs.length > 0) {
        const end = heredocs.shift()
        while (i < script.length) {
          const next = script.indexOf('\n', i)
          const line = script.slice(i, next === -1 ? script.length : next)
          i = next === -1 ? script.length : next + 1
          if (line.trim() === end) break
        }
      }
    }
    // $( ) or a backtick: its commands are listed, and the word keeps a "$".
    const substitution = () => {
      if (script[i] === '`') {
        i++
        parse('`')
      } else {
        i += 2
        parse(')')
      }
      add('$')
    }

    while (i < script.length) {
      const char = script[i]
      if (char === closer) {
        i++
        break
      }
      if (char === '\\') {
        if (script[i + 1] !== '\n') add(script[i + 1] ?? '')
        i += 2
      } else if (char === '\'') {
        const end = script.indexOf('\'', i + 1)
        add(script.slice(i + 1, end === -1 ? script.length : end))
        i = end === -1 ? script.length : end + 1
      } else if (char === '"') {
        add('')
        i++
        while (i < script.length && script[i] !== '"') {
          if (script[i] === '\\' && '"\\$`\n'.includes(script[i + 1])) {
            add(script[i + 1])
            i += 2
          } else if (script.startsWith('$(', i) || script[i] === '`') {
            substitution()
          } else {
            add(script[i++])
          }
        }
        i++
      } else if (script.startsWith('$(', i) || char === '`') {
        substitution()
      } else if (char === '#' && word === null) {
        while (i < script.length && script[i] !== '\n') i++
      } else if (char === '<' && script[i + 1] === '<' && script[i + 2] !== '<') {
        endWord()
        const found = /^<<-?[ \t]*(['"]?)([\w-]+)\1/.exec(script.slice(i))
        if (found !== null) heredocs.push(found[2])
        i += found?.[0].length ?? 2
      } else if (char === '<' || char === '>') {
        endWord()
        i += script[i + 1] === '&' ? 2 : 1
      } else if (char === ' ' || char === '\t') {
        endWord()
        i++
      } else if (char === '\n') {
        endCommand()
        i++
        skipHeredocs()
      } else if (char === '(') {
        endCommand()
        i++
        parse(')')
      } else if (';&|)'.includes(char)) {
        endCommand()
        i++
      } else {
        add(char)
        i++
      }
    }
    endCommand()
  }

  parse(null)
  return commands
}

// The value of a flag given as `--flag value`, `--flag=value` or `-fvalue`.
function flagValues (args, ...flags) {
  const values = []
  args.forEach((arg, i) => {
    for (const flag of flags) {
      if (arg === flag) values.push(args[i + 1] ?? '')
      else if (flag.startsWith('--') && arg.startsWith(`${flag}=`)) values.push(arg.slice(flag.length + 1))
      else if (!flag.startsWith('--') && arg.startsWith(flag) && arg.length > 2) values.push(arg.slice(2))
    }
  })
  return values
}

// Arguments that aren't flags or flags' values.
function positionals (args, valueFlags) {
  const found = []
  for (let i = 0; i < args.length; i++) {
    if (valueFlags.includes(args[i])) i++
    else if (!args[i].startsWith('-')) found.push(args[i])
  }
  return found
}

function readsOnlySafeFields (args) {
  if (args.includes('--comments') || args.includes('-c')) return false
  const fields = flagValues(args, '--json').join(',').split(',').filter(field => field !== '')
  const jq = flagValues(args, '--jq', '-q').at(-1) ?? ''
  const branches = numbersOnly.test(jq) && flagValues(args, '--template', '-t').length === 0
  return fields.length > 0 && fields.every(field => safeFields.has(field) || (field === 'headRefName' && branches))
}

function judgeApi (args) {
  const endpoint = positionals(args, ['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field',
    '-q', '--jq', '-t', '--template', '--input', '--hostname', '--cache', '-p', '--preview'])[0] ?? ''
  if (endpoint === 'graphql') {
    const query = flagValues(args, '-f', '--raw-field', '-F', '--field')
      .find(value => value.startsWith('query='))?.slice('query='.length)
    // A query from a file or a variable can't be checked.
    if (query === undefined || /^[$@]/.test(query) ||
      /issue|pullrequest|comment|search|discussion|review|timeline|node|resource|project|commit/i.test(query)) {
      return denial('this `gh api graphql` query')
    }
    return null
  }
  const path = endpoint.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
  if (/(^|\/)issues\/[^/]+\/labels(\/[^/]*)?$/.test(path)) return null
  if (/(^|\/)(issues|pulls|comments|discussions|events|timeline|notifications|search|projects|projectsV2)(\/|$)/.test(path)) {
    return denial(`\`gh api ${endpoint}\``)
  }
  return null
}

function judgeGh (args) {
  const [group, action] = positionals(args, ['-R', '--repo', '--hostname', '--json', '--jq', '-q', '--template', '-t'])
  if (group === 'api') return judgeApi(args.slice(args.indexOf('api') + 1))
  if (group === 'search') return denial('`gh search`')
  if ((group === 'issue' || group === 'pr') && ['view', 'list', 'ls', 'status'].includes(action)) {
    return action !== 'status' && readsOnlySafeFields(args) ? null : denial(`\`gh ${group} ${action}\``)
  }
  return null
}

const githubUrl = /(^|\/\/|@)(((www|api|gist)\.)?github\.com|[\w-]+\.githubusercontent\.com)([:/?#]|$)/i
const wrappers = new Set(['!', '{', 'builtin', 'command', 'do', 'elif', 'else', 'env', 'exec', 'find', 'if', 'nice',
  'nohup', 'stdbuf', 'sudo', 'then', 'time', 'timeout', 'until', 'while', 'xargs'])
const programs = new Set(['gh', 'curl', 'wget', 'bash', 'sh', 'zsh', 'eval'])

function judgeCommand (script, depth = 0) {
  if (depth > 4) return denial('a command nested this deeply')
  for (const words of shellCommands(script)) {
    let start = words.findIndex(word => !/^\w+\+?=/.test(word))
    if (start === -1) continue
    if (wrappers.has(basename(words[start]))) start = words.findIndex((word, i) => i > start && programs.has(basename(word)))
    if (start === -1) continue
    const program = basename(words[start])
    const args = words.slice(start + 1)
    let reason = null
    if (program === 'gh') {
      reason = judgeGh(args)
    } else if (program === 'curl' || program === 'wget') {
      if (args.some(arg => githubUrl.test(arg))) reason = denial(`\`${program}\` of GitHub`)
    } else if (program === 'eval') {
      reason = judgeCommand(args.join(' '), depth + 1)
    } else if (['bash', 'sh', 'zsh'].includes(program)) {
      const flag = args.findIndex(arg => /^-[a-z]*c$/.test(arg))
      if (flag !== -1) reason = judgeCommand(args[flag + 1] ?? '', depth + 1)
    }
    if (reason !== null) return reason
  }
  return null
}

function judgeUrl (url) {
  return githubUrl.test(url) ? denial('fetching GitHub') : null
}

function judgeMcp (name, args) {
  const tool = /(?:^|[_./:])(read_issue|list_issues|pull_request_read)$/.exec(name)?.[1]
  if (tool === undefined) return null
  if (tool === 'pull_request_read') {
    const sections = args?.sections
    const safe = Array.isArray(sections) && sections.length > 0 &&
      sections.every(section => section === 'checks' || section === 'diff')
    return safe ? null : denial('`pull_request_read` (other than `sections` of checks and diff)')
  }
  return denial(`\`${tool}\``)
}

function judgeClaude ({ tool_name: name, tool_input: input }) {
  if (typeof input?.command === 'string') return judgeCommand(input.command)
  if (name === 'WebFetch') return judgeUrl(String(input?.url ?? ''))
  return judgeMcp(String(name), input)
}

function judgeAntigravity ({ toolCall: { name, args = {} } }) {
  const command = args.CommandLine ?? (name === 'send_command_input' ? args.Input : undefined)
  if (typeof command === 'string') return judgeCommand(command)
  const url = args.Url ?? args.url
  if (typeof url === 'string' && /url|browser|web|page/i.test(name)) return judgeUrl(url)
  // An MCP tool called directly, or through a tool that names it in its arguments.
  const input = args.Arguments ?? args
  return judgeMcp(String(args.ToolName ?? name), typeof input === 'string' ? JSON.parse(input) : input)
}

const antigravity = process.argv.includes('--antigravity')
let reason
try {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  reason = antigravity ? judgeAntigravity(payload) : judgeClaude(payload)
} catch (error) {
  reason = `Blocked: the read guard could not check this call (${error.message}).`
}
if (antigravity) {
  // Antigravity treats an answer with no decision as a denial. "ask" leaves
  // allowed calls to the usual permission rules; "allow" would skip them.
  console.log(JSON.stringify(reason === null ? { decision: 'ask' } : { decision: 'deny', reason }))
} else if (reason !== null) {
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }
  }))
}
