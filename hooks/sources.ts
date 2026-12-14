import type { EngineInterface, SessionMessage } from 'claude-code'

type Engine = EngineInterface

const PER_MESSAGE = 2500
const PER_SOURCE = 20000

function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text
  }
  const half = Math.floor(max / 2)

  return `${text.slice(0, half)}\n[...cut...]\n${text.slice(-half)}`
}

/** Drops the reminders and context blocks the harness adds to user rows. */
function strip(text: string): string {
  return text
    .replace(/<(system-reminder|command-[a-z-]+|local-command-[a-z-]+)>[\s\S]*?<\/\1>/g, '')
    .trim()
}

/** The conversation as plain lines: who said what, and which tools ran. */
export function transcript(messages: readonly SessionMessage[], max: number): string {
  const lines: string[] = []

  for (const message of messages) {
    const text = strip(message.text)

    if (message.role === 'user' && text !== '') {
      lines.push(`PERSON: ${cut(text, PER_MESSAGE)}`)
    }
    if (message.role === 'assistant') {
      if (text !== '') {
        lines.push(`AGENT: ${cut(text, PER_MESSAGE)}`)
      }
      const tools = message.toolUses.map(use => use.tool)

      if (tools.length > 0) {
        lines.push(`(agent used: ${[...new Set(tools)].join(', ')})`)
      }
    }
  }

  // Keep the newest lines when the whole is too long.
  let total = 0
  const kept: string[] = []

  for (const line of lines.reverse()) {
    total += line.length + 1
    if (total > max) {
      break
    }
    kept.push(line)
  }

  return kept.reverse().join('\n')
}

function allText(messages: readonly SessionMessage[]): string {
  return messages
    .map(message =>
      [message.text, ...message.toolUses.map(use => JSON.stringify(use.input))].join('\n'),
    )
    .join('\n')
}

function lastMatch(text: string, pattern: RegExp): string[] {
  const found = [...text.matchAll(pattern)].map(match => match[0])

  return [...new Set(found.reverse())]
}

async function run($: Engine, argv: string[], cwd: string): Promise<string | undefined> {
  try {
    const result = await $.process.run(argv, { cwd, timeoutMs: 30000 })

    return result.exitCode === 0 && result.stdout.trim() !== '' ? result.stdout : undefined
  } catch {
    return undefined
  }
}

/** The logbook the conversation names last, if it is on disk. */
async function logbook($: Engine, text: string, cwd: string): Promise<string | undefined> {
  for (const path of lastMatch(text, /logbooks\/[\w.-]+\.md/g).slice(0, 2)) {
    try {
      const body = await $.fs.read(`${cwd}/${path}`)

      return `## Logbook ${path}\n${cut(body, PER_SOURCE)}`
    } catch {
      // Not in this checkout: try the next one.
    }
  }

  return undefined
}

const PR_FIELDS = 'number,title,url,state,body,reviewDecision,reviews,comments'

/** The pull request the conversation links, else the one for this branch. */
async function pullRequest($: Engine, text: string, cwd: string): Promise<string | undefined> {
  const linked = lastMatch(text, /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)[0]
  const argv = ['gh', 'pr', 'view', ...(linked ? [linked] : []), '--json', PR_FIELDS]
  const out = await run($, argv, cwd)

  return out === undefined ? undefined : `## Pull request\n${cut(out, PER_SOURCE)}`
}

const LARK = /https:\/\/[\w.-]+\.(?:larksuite\.com|feishu\.cn|larkoffice\.com)\/(?:docx|wiki|record|base)\/[\w-]+(?:\?[^\s)"'<>]*)?/g

/** Up to three Lark docs or ticket records the conversation links. */
async function lark($: Engine, text: string, cwd: string): Promise<string[]> {
  const found: string[] = []

  const urls = lastMatch(text, LARK).slice(0, 3)
  const seen = new Set<string>()

  while (urls.length > 0 && found.length < 4) {
    const url = urls.shift()!

    if (seen.has(url)) {
      continue
    }
    seen.add(url)
    const isDoc = /\/(docx|wiki)\//.test(url)
    const out = isDoc
      ? await run($, ['lark-cli', 'docs', '+fetch', '--doc', url, '--doc-format', 'markdown'], cwd)
      : await record($, url, cwd)

    if (out !== undefined) {
      found.push(`## Lark ${isDoc ? 'doc' : 'record'} ${url}\n${cut(out, PER_SOURCE)}`)
      // A ticket record usually links its doc: read that next.
      if (!isDoc) {
        urls.unshift(...lastMatch(out, LARK).filter(link => /\/(docx|wiki)\//.test(link)).slice(0, 1))
      }
    }
  }

  return found
}

function findKey(value: unknown, names: readonly string[]): string | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined
  }
  const entries = Object.entries(value)

  // A key at this level wins over one nested deeper (the resolver's hints hold ids too).
  for (const [key, inner] of entries) {
    if (names.includes(key) && typeof inner === 'string') {
      return inner
    }
  }
  for (const [key, inner] of entries) {
    if (key === 'hint') {
      continue
    }
    const deeper = findKey(inner, names)

    if (deeper !== undefined) {
      return deeper
    }
  }

  return undefined
}

async function record($: Engine, url: string, cwd: string): Promise<string | undefined> {
  const resolved = await run($, ['lark-cli', 'base', '+url-resolve', '--url', url], cwd)

  if (resolved === undefined) {
    return undefined
  }
  let value: unknown

  try {
    value = JSON.parse(resolved)
  } catch {
    return undefined
  }
  const base = findKey(value, ['base_token', 'app_token', 'baseToken'])
  const table = findKey(value, ['table_id', 'tableId'])
  const id = findKey(value, ['record_id', 'recordId'])

  if (base === undefined || table === undefined || id === undefined) {
    return undefined
  }

  return run(
    $,
    ['lark-cli', 'base', '+record-get', '--base-token', base, '--table-id', table, '--record-id', id],
    cwd,
  )
}

/** Everything known about the task, for building the notepad from history. */
export async function gather($: Engine, messages: readonly SessionMessage[]): Promise<{
  text: string
  found: string[]
}> {
  const cwd = await $.session.cwd()
  const all = allText(messages)
  const found: string[] = []
  const parts: string[] = []

  const [book, pr, docs] = await Promise.all([
    logbook($, all, cwd),
    pullRequest($, all, cwd),
    lark($, all, cwd),
  ])

  if (book !== undefined) {
    parts.push(book)
    found.push('logbook')
  }
  if (pr !== undefined) {
    parts.push(pr)
    found.push('PR')
  }
  if (docs.length > 0) {
    parts.push(...docs)
    found.push(docs.length === 1 ? 'Lark link' : `${docs.length} Lark links`)
  }

  parts.push(`## Conversation\n${transcript(messages, 120000)}`)

  return { text: parts.join('\n\n'), found }
}
