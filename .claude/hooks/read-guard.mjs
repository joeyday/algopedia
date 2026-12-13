#!/usr/bin/env node
// PreToolUse hook: deny the common ways of reading GitHub issue and PR text
// other than the sanitizer. Claude Code runs it from .claude/settings.json,
// Antigravity (with --antigravity) from .agents/hooks.json. Commands that
// return no free text stay allowed.
//
// It also fences credentials off from automated threads: in a thread chain that
// joeyday didn't start in T3, it denies the common ways to reach secrets.
//
// This catches what an agent would ordinarily reach for. It is not a sandbox:
// a command built to get around it can.
//
// Node built-ins only, so it works in a worktree that has no node_modules.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

const sanitizer = 'node .claude/skills/implement-issues/sanitize.mjs'
const denial = what => `Blocked: ${what} would read GitHub issue or PR text that hasn't been sanitized. ` +
  `Use \`${sanitizer} issue N\`, \`pr N\`, \`list [--label L] [--milestone M]\` or \`check N\` (state, labels, milestone, blockers, open PRs). ` +
  'If it can\'t find a module, run `npm ci` first.'

// `--json` fields that hold no text an outsider can write.
// `author` and `assignees` are left out: they carry display names.
const safeFields = new Set(['additions', 'baseRefName', 'baseRefOid', 'changedFiles',
  'closed', 'closedAt', 'createdAt', 'deletions', 'headRefOid', 'id', 'isCrossRepository', 'isDraft', 'labels',
  'mergeStateStatus', 'mergeable', 'mergedAt', 'number', 'reviewDecision', 'state', 'statusCheckRollup',
  'updatedAt', 'url'])
// The open-PR check: reads branch names but prints only numbers.
const numbersOnly = /^\.\[\] \| select\(\.headRefName \| startswith\("[\w./-]*"\)\) \| \.number$/

const tokenReference = /^\$\{?[#!]?OP_SERVICE_ACCOUNT_TOKEN/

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
        if (!quoted && tokenReference.test(script.slice(i, i + 40))) {
          commands.push(Object.assign([script.slice(i, i + 40)], { redirects: [] }))
          i++
        } else if (!quoted && script[i] === '\\') i += 2
        else if (!quoted && (script.startsWith('$(', i) || script[i] === '`')) substitution()
        else i++
      }
    }
  }

  function parse (closer) {
    let words = []
    let redirects = []
    let word = null
    let redirecting = false
    const add = text => { word = (word ?? '') + text }
    const endWord = () => {
      if (word === null) return
      if (redirecting) redirects.push(word)
      else words.push(word)
      word = null
      redirecting = false
    }
    const endCommand = () => {
      endWord()
      if (words.length > 0 || redirects.length > 0) commands.push(Object.assign(words, { redirects }))
      words = []
      redirects = []
      redirecting = false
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
        // A number right before is the file descriptor, not an argument.
        if (word !== null && /^\d+$/.test(word)) word = null
        endWord()
        redirecting = true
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
  // An `env` with no command after it prints the environment.
  let bareEnv = false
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
      if (name === 'env') bareEnv = true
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
  return bareEnv ? [['env']] : []
}

// Every command a script runs, including through `eval` and `sh -c`.
function * commandsRun (script, depth = 0) {
  if (depth > 4) {
    yield { tooDeep: true }
    return
  }
  for (const words of shellCommands(script)) {
    const found = commandsIn(words)
    yield { words: [...words, ...words.redirects] }
    for (const [name, ...args] of found) {
      const program = basename(name)
      yield { program, args }
      if (program === 'eval') yield * commandsRun(args.join(' '), depth + 1)
      if (['bash', 'sh', 'zsh'].includes(program)) {
        const flag = args.findIndex(arg => /^-[a-z]*c[a-z]*$/.test(arg))
        if (flag === -1) continue
        const inner = args.slice(flag + 1).find(arg => arg !== '--' && !/^[-+]/.test(arg))
        yield * commandsRun(inner ?? '', depth + 1)
      }
    }
  }
}

function judgeProgram (program, args) {
  if (program === 'gh') return judgeGh(args)
  if (program === 'curl' || program === 'wget') {
    return args.some(arg => githubUrl.test(arg)) ? denial(`\`${program}\` of GitHub`) : null
  }
  return null
}

function judgeCommand (script) {
  for (const { program, args, tooDeep } of commandsRun(script)) {
    if (tooDeep === true) return denial('a command nested this deeply')
    const reason = program === undefined ? null : judgeProgram(program, args)
    if (reason !== null) return reason
  }
  return secretsIn(script)
}

// A path as a tool might give it: plain, or as a `file:` URI.
const filePath = value => value.replace(/^file:\/\/(localhost)?/i, '').replace(/%20/g, ' ')

const keychains = /^([\w-]*=)?(~[^/]*|\$\{?HOME\}?|\/Users\/[^/]+|\.{1,2})?\/?Library\/Keychains(\/|$)/i

// Whether `ps` is asked to show each process's environment: `e` among BSD-style
// options, or `-E`. A plain `-e` only means every process.
function showsEnvironment (args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!/^-?[a-z]+$/i.test(arg)) continue
    if (arg.startsWith('-') ? arg.includes('E') : /e/i.test(arg)) return true
    // The last letter of a cluster may take the next word as its value.
    if (/[oOpuUgGt]$/.test(arg)) i++
  }
  return false
}

// The `git` subcommand: the first word after git's own flags.
function gitSubcommand (args) {
  let i = 0
  while (i < args.length && args[i].startsWith('-')) {
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path'].includes(args[i]) ? 2 : 1
  }
  return args[i] ?? ''
}

// How a command would reach a secret, or null.
function secretUse (program, args) {
  const names = args.filter(arg => !/^[-+]/.test(arg))
  if (program === 'op' || program === 'security' || program === 'printenv') return `\`${program}\``
  if (program === 'env') return 'a bare `env`'
  if (program === 'set' && args.length === 0) return 'a bare `set`'
  if (['declare', 'typeset', 'export'].includes(program)) {
    const flags = args.filter(arg => /^[-+][a-z]/i.test(arg))
    const lists = names.length === 0 && !flags.some(flag => /f/i.test(flag))
    // zsh, Antigravity's shell, also prints a variable that is only named, and
    // those matching a pattern with `-m`.
    const prints = flags.some(flag => /p/i.test(flag)) || (program !== 'export' &&
      (flags.some(flag => flag.includes('m')) || (flags.length === 0 && names.some(name => !name.includes('=')))))
    return lists || prints ? `\`${program}\` printing variables` : null
  }
  if (program === 'local') {
    // In zsh, `local` on its own, or with `-p`, prints exported variables too.
    const flags = args.filter(arg => /^[-+][a-z]/i.test(arg))
    const lists = names.length === 0 && !flags.some(flag => /f/i.test(flag))
    const prints = flags.some(flag => /[mp]/i.test(flag)) || args.includes('OP_SERVICE_ACCOUNT_TOKEN')
    return lists || prints ? '`local` printing variables' : null
  }
  // Credential helpers print the token or password they hold.
  if (program.startsWith('git-credential') || (program === 'git' && gitSubcommand(args).startsWith('credential'))) {
    return 'a git credential helper'
  }
  if (program === 'ps' && showsEnvironment(args)) return '`ps` showing environments'
  if (program === 'gh') {
    const [group, action] = positionals(args, ['-h', '--hostname', '-R', '--repo', '-u', '--user'])
    if (group !== 'auth') return null
    if (action === 'token') return '`gh auth token`'
    if (action === 'git-credential') return '`gh auth git-credential`'
    const shown = args.some(arg => arg.startsWith('--show-token') || /^-[a-z]*t/.test(arg))
    return action === 'status' && shown ? '`gh auth status --show-token`' : null
  }
  return null
}

// Marks a use of credentials, which is denied only in automated threads.
const secret = what => ({ secret: what })

function secretsIn (script) {
  for (const { program, args, words } of commandsRun(script)) {
    if (words?.some(word => keychains.test(word)) === true) return secret('reading the Keychain files')
    if (words?.some(word => /\$\{?[#!]?OP_SERVICE_ACCOUNT_TOKEN/.test(word)) === true) {
      return secret('printing the 1Password token')
    }
    const use = program === undefined ? null : secretUse(program, args)
    if (use !== null) return secret(use)
  }
  return null
}

const judgePaths = values => values.some(value => typeof value === 'string' && keychains.test(filePath(value)))
  ? secret('reading the Keychain files')
  : null

// Whether joeyday started this thread's chain in T3: the root, found by walking
// up the parents, was created by the user. Anything unknown counts as not.
function startedByJoey () {
  const local = join(homedir(), '.local', 'bin', 't3')
  // ALGOPEDIA_T3 lets the tests stand in for T3.
  const t3 = process.env.ALGOPEDIA_T3 ?? (existsSync(local) ? local : 't3')
  let id = process.env.T3CODE_THREAD_ID
  const seen = new Set()
  while (typeof id === 'string' && id !== '' && !seen.has(id) && seen.size < 12) {
    seen.add(id)
    const { thread } = JSON.parse(execFileSync(t3, ['thread', 'show', id, '--json'],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }))
    if (thread.parentThreadId === null) return thread.createdBy === 'user'
    id = thread.parentThreadId
  }
  return false
}

// Turn a use of credentials into a denial, unless the thread may have them.
function settle (verdict) {
  if (verdict === null || typeof verdict === 'string') return verdict
  try {
    if (startedByJoey()) return null
  } catch {}
  return `Blocked: ${verdict.secret} would reach credentials, which aren't available in automated threads. ` +
    'This task needs Joey: stop and tell him.'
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

// A page for T3 to draw can pull in a file or a GitHub page.
const githubInPage = /(\/\/|@)(((www|api|gist)\.)?github\.com|[\w-]+\.githubusercontent\.com)(?![\w.-])/i

function judgePage ({ path, html }) {
  const given = [path, html].filter(value => value !== undefined)
  if (given.length === 0 || given.some(value => typeof value !== 'string')) return unchecked('no path or html')
  if (given.some(value => githubInPage.test(value) || githubUrl.test(value))) return denial('a page that loads GitHub')
  const reads = judgePaths([path]) !== null || /Library\/Keychains/i.test(html ?? '')
  return reads ? secret('reading the Keychain files') : null
}

const t3Reads = new Set(['read_issue', 'list_issues', 'list_thread_issues', 'list_thread_pull_requests',
  'pull_request_list', 'read_pull_request_guide'])

function judgeMcp (name, input) {
  const tool = /(?:^|[_./:])(read_issue|list_issues|list_thread_issues|list_thread_pull_requests|pull_request_list|read_pull_request_guide|pull_request_read|preview_open|preview_navigate|html_preview|html_render)$/.exec(name)?.[1]
  if (tool === undefined) return null
  if (t3Reads.has(tool)) return denial(`\`${tool}\``)
  if (tool === 'preview_open' || tool === 'preview_navigate') return judgePreview(input)
  if (tool === 'html_preview' || tool === 'html_render') return judgePage(input)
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
  if (name === 'Read') return required(input, 'file_path', path => judgePaths([path]))
  if (name === 'Grep') return judgePaths([input.path])
  if (name === 'Glob') return judgePaths([input.path, input.pattern])
  return judgeMcp(name, input)
}

function judgeAntigravity (payload) {
  const call = isObject(payload) ? payload.toolCall : undefined
  if (!isObject(call) || typeof call.name !== 'string' || call.name === '') return unchecked('no tool name')
  const { name, args } = call
  if (!isObject(args)) return unchecked('no arguments')
  // Runs Python on the host, where no rule here can see what it does.
  if (name === 'run_workflow') {
    return 'Blocked: `run_workflow` runs code that can\'t be checked. Use `run_command`, which is.'
  }
  // The generic way into MCP tools: judge the tool inside as itself.
  if (name === 'call_mcp_tool') {
    const { ServerName: server, ToolName: tool } = args
    const input = typeof args.Arguments === 'string' ? JSON.parse(args.Arguments) : args.Arguments
    if (typeof server !== 'string' || server === '' || typeof tool !== 'string' || tool === '' || !isObject(input)) {
      return unchecked('no ServerName, ToolName and Arguments')
    }
    return judgeAntigravity({ toolCall: { name: `mcp_${server}_${tool}`, args: input } })
  }
  if (name === 'run_command') return required(args, 'CommandLine', judgeCommand)
  // Typing into a running command.
  if (name === 'send_command_input') return required(args, 'Input', judgeCommand)
  if (name === 'manage_task') {
    if (typeof args.Action !== 'string') return unchecked('no Action')
    if (args.Input === undefined) return /input/i.test(args.Action) ? unchecked('no Input') : null
    return required(args, 'Input', judgeCommand)
  }
  // The file tools, whatever they call the argument that names the place.
  if (/^(view_|list_dir|grep_search|find_by_name|read_file|read_resource)/.test(name)) {
    return judgePaths(Object.entries(args).filter(([key]) => /path|dir|file|uri/i.test(key)).map(([, value]) => value))
  }
  if (name === 'read_url_content' || name === 'open_browser_url') return required(args, 'Url', judgeUrl)
  // An MCP tool.
  const reason = judgeMcp(name, args)
  const url = args.Url ?? args.url
  return reason ?? (/browser/i.test(name) && typeof url === 'string' ? judgeUrl(url) : null)
}

const antigravity = process.argv.includes('--antigravity')
let reason
try {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  reason = settle(antigravity ? judgeAntigravity(payload) : judgeClaude(payload))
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
