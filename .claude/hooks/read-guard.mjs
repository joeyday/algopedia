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
// `author` and `assignees` are left out: they carry display names.
const safeFields = new Set(['additions', 'baseRefName', 'baseRefOid', 'changedFiles',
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

  // $( ) or a backtick at `i`: its commands are listed too.
  function substitution () {
    if (script[i] === '`') {
      i++
      parse('`')
    } else {
      i += 2
      parse(')')
    }
  }

  // Past the bodies of the heredocs begun on the last line. An unquoted one
  // still runs its substitutions.
  function skipHeredocs () {
    while (heredocs.length > 0) {
      const { end, quoted } = heredocs.shift()
      let lineStart = true
      while (i < script.length) {
        if (lineStart) {
          const next = script.indexOf('\n', i)
          if (script.slice(i, next === -1 ? script.length : next).trim() === end) {
            i = next === -1 ? script.length : next + 1
            break
          }
        }
        lineStart = script[i] === '\n'
        if (!quoted && script[i] === '\\') i += 2
        else if (!quoted && (script.startsWith('$(', i) || script[i] === '`')) substitution()
        else i++
      }
    }
  }

  function parse (closer) {
    let words = []
    let word = null
    const add = text => { word = (word ?? '') + text }
    const endWord = () => { if (word !== null) words.push(word); word = null }
    const endCommand = () => { endWord(); if (words.length > 0) commands.push(words); words = [] }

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
            add('$')
          } else {
            add(script[i++])
          }
        }
        i++
      } else if (script.startsWith('$(', i) || char === '`') {
        substitution()
        add('$')
      } else if (char === '#' && word === null) {
        while (i < script.length && script[i] !== '\n') i++
      } else if (char === '<' && script[i + 1] === '<' && script[i + 2] !== '<') {
        endWord()
        const found = /^<<-?[ \t]*(\\?)(['"]?)([\w-]+)\2/.exec(script.slice(i))
        if (found !== null) heredocs.push({ end: found[3], quoted: found[1] !== '' || found[2] !== '' })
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
  const path = endpoint.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
  if (/(^|\/)graphql\/?$/i.test(path)) {
    const query = flagValues(args, '-f', '--raw-field', '-F', '--field')
      .find(value => value.startsWith('query='))?.slice('query='.length)
    // A query from a file or a variable can't be checked.
    if (query === undefined || /^[$@]/.test(query) ||
      /issue|pullrequest|comment|search|discussion|review|timeline|node|resource|project|commit/i.test(query)) {
      return denial('this `gh api graphql` query')
    }
    return null
  }
  if (/(^|\/)issues\/[^/]+\/labels(\/[^/]*)?$/.test(path)) return null
  if (/(^|\/)(issues|pulls|comments|discussions|events|timeline|notifications|search|projects|projectsV2)(\/|$)/.test(path)) {
    return denial(`\`gh api ${endpoint}\``)
  }
  return null
}

// `gh issue` and `gh pr` subcommands that print no one's text.
const writing = new Set(['checkout', 'checks', 'close', 'comment', 'create', 'delete', 'develop', 'diff', 'edit',
  'lock', 'merge', 'pin', 'ready', 'reopen', 'revert', 'review', 'transfer', 'unlock', 'unpin', 'update-branch'])

const reading = ['view', 'list', 'ls', 'status']
// `gh` flags that can come before a command and take the next word.
const leadingValueFlags = ['-R', '--repo', '--hostname', '--json', '--jq', '-q', '--template', '-t']

function judgeGh (args) {
  let at = 0
  while (at < args.length && args[at].startsWith('-')) at += leadingValueFlags.includes(args[at]) ? 2 : 1
  const group = args[at]
  const rest = args.slice(at + 1)
  if (group === 'api') return judgeApi(rest)
  if (group === 'search') return denial('`gh search`')
  if (group !== 'issue' && group !== 'pr') return null
  while (/^(-R|--repo)/.test(rest[0] ?? '')) rest.splice(0, ['-R', '--repo'].includes(rest[0]) ? 2 : 1)
  const judge = word => {
    if (reading.includes(word)) {
      return word !== 'status' && readsOnlySafeFields(args) ? null : denial(`\`gh ${group} ${word}\``)
    }
    return word === undefined || writing.has(word) ? null : denial(`\`gh ${group} ${word}\``)
  }
  if (rest[0] === undefined || !rest[0].startsWith('-')) return judge(rest[0])
  // Another flag comes first, and which flags take a value isn't known here, so
  // a reading subcommand counts wherever it appears.
  const words = positionals(rest, ['-R', '--repo'])
  return judge(words.find(word => reading.includes(word)) ?? words[0])
}

const githubUrl = /(^|\/\/|@)(((www|api|gist)\.)?github\.com|[\w-]+\.githubusercontent\.com)([:/?#]|$)/i

// Words that come before the command they run, with those of their flags that
// take the next word as a value.
const prefixes = new Map(Object.entries({
  '!': [],
  '{': [],
  builtin: [],
  command: [],
  do: [],
  elif: [],
  else: [],
  exec: ['-a'],
  if: [],
  nohup: [],
  then: [],
  time: [],
  until: [],
  while: [],
  env: ['-u', '--unset', '-C', '--chdir'],
  nice: ['-n', '--adjustment'],
  stdbuf: ['-i', '-o', '-e'],
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-r', '-t', '-U'],
  timeout: ['-s', '--signal', '-k', '--kill-after'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a']
}))

// The commands a line of words runs, each from its program on.
function commandsIn (words) {
  let i = 0
  while (i < words.length) {
    const name = basename(words[i])
    if (/^\w+\+?=/.test(words[i])) {
      i++
    } else if (name === 'find') {
      return words.flatMap((word, at) => ['-exec', '-execdir', '-ok', '-okdir'].includes(word)
        ? commandsIn(words.slice(at + 1))
        : [])
    } else if (name === 'function') {
      i += 2
    } else if (prefixes.has(name)) {
      const valueFlags = prefixes.get(name)
      i++
      while (i < words.length && words[i].startsWith('-')) {
        // `command -v` only looks a program up.
        if (name === 'command' && /^-[vV]$/.test(words[i])) return []
        // `env -S` takes a whole command line.
        if (name === 'env' && (words[i] === '-S' || words[i] === '--split-string')) {
          return [['eval', ...words.slice(i + 1)]]
        }
        i += valueFlags.includes(words[i]) ? 2 : 1
      }
      // `timeout` takes a duration before the command.
      if (name === 'timeout') i++
    } else {
      return [words.slice(i)]
    }
  }
  return []
}

function judgeProgram (program, args, depth) {
  if (program === 'gh') return judgeGh(args)
  if (program === 'curl' || program === 'wget') {
    return args.some(arg => githubUrl.test(arg)) ? denial(`\`${program}\` of GitHub`) : null
  }
  if (program === 'eval') return judgeCommand(args.join(' '), depth + 1)
  if (['bash', 'sh', 'zsh'].includes(program)) {
    const flag = args.findIndex(arg => /^-[a-z]*c[a-z]*$/.test(arg))
    if (flag === -1) return null
    const script = args.slice(flag + 1).find(arg => arg !== '--' && !/^[-+]/.test(arg))
    return judgeCommand(script ?? '', depth + 1)
  }
  return null
}

function judgeCommand (script, depth = 0) {
  if (depth > 4) return denial('a command nested this deeply')
  for (const words of shellCommands(script)) {
    for (const [program, ...args] of commandsIn(words)) {
      const reason = judgeProgram(basename(program), args, depth)
      if (reason !== null) return reason
    }
  }
  return null
}

function judgeUrl (url) {
  // A bare host is a URL too.
  return githubUrl.test(url.trim()) ? denial('fetching GitHub') : null
}

// What each hooked tool must be given, so that a call that has changed shape is
// denied and not waved through.
const unchecked = what => `Blocked: the read guard could not check this call (${what}).`
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)
const required = (input, key, judge) => typeof input[key] === 'string'
  ? judge(input[key])
  : unchecked(`no ${key}`)

function judgePreview (input) {
  const urls = [input.url, input.target?.url]
  if (urls.some(url => url !== undefined && typeof url !== 'string')) return unchecked('a url that is not text')
  return urls.map(url => url === undefined ? null : judgeUrl(url)).find(reason => reason !== null) ?? null
}

const t3Reads = new Set(['read_issue', 'list_issues', 'list_thread_issues', 'list_thread_pull_requests',
  'pull_request_list'])

function judgeMcp (name, input) {
  const tool = /(?:^|[_./:])(read_issue|list_issues|list_thread_issues|list_thread_pull_requests|pull_request_list|pull_request_read|preview_open|preview_navigate)$/.exec(name)?.[1]
  if (tool === undefined) return null
  if (t3Reads.has(tool)) return denial(`\`${tool}\``)
  if (tool === 'preview_open' || tool === 'preview_navigate') return judgePreview(input)
  const sections = input.sections
  const safe = Array.isArray(sections) && sections.length > 0 &&
    sections.every(section => section === 'checks' || section === 'diff')
  return safe ? null : denial('`pull_request_read` (other than `sections` of checks and diff)')
}

function judgeClaude (payload) {
  if (!isObject(payload) || typeof payload.tool_name !== 'string' || payload.tool_name === '') {
    return unchecked('no tool name')
  }
  const { tool_name: name, tool_input: input } = payload
  if (!isObject(input)) return unchecked('no tool input')
  if (name === 'Bash') return required(input, 'command', judgeCommand)
  // A Monitor watches either a command or a WebSocket.
  if (name === 'Monitor' && input.command === undefined) {
    return isObject(input.ws) ? required(input.ws, 'url', judgeUrl) : unchecked('no command')
  }
  if (name === 'Monitor') return required(input, 'command', judgeCommand)
  if (name === 'WebFetch') return required(input, 'url', judgeUrl)
  return judgeMcp(name, input)
}

function judgeAntigravity (payload) {
  const call = isObject(payload) ? payload.toolCall : undefined
  if (!isObject(call) || typeof call.name !== 'string' || call.name === '') return unchecked('no tool name')
  const { name, args } = call
  if (!isObject(args)) return unchecked('no arguments')
  if (name === 'run_command') return required(args, 'CommandLine', judgeCommand)
  // Typing into a running command.
  if (name === 'send_command_input') return required(args, 'Input', judgeCommand)
  if (name === 'manage_task') {
    if (typeof args.Action !== 'string') return unchecked('no Action')
    if (args.Input === undefined) return /input/i.test(args.Action) ? unchecked('no Input') : null
    return required(args, 'Input', judgeCommand)
  }
  if (name === 'read_url_content' || name === 'open_browser_url') return required(args, 'Url', judgeUrl)
  // An MCP tool called directly, or through a tool that names it in its arguments.
  if (name !== 'call_mcp_tool') {
    const reason = judgeMcp(name, args)
    const url = args.Url ?? args.url
    return reason ?? (/browser/i.test(name) && typeof url === 'string' ? judgeUrl(url) : null)
  }
  const input = typeof args.Arguments === 'string' ? JSON.parse(args.Arguments) : args.Arguments
  if (typeof args.ToolName !== 'string' || !isObject(input)) return unchecked('no ToolName and Arguments')
  return judgeMcp(args.ToolName, input)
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
