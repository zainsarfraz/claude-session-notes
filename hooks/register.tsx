import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMessage } from 'claude-code'

import type { Notebook, PaneView } from '../types'
import { addMine, apply, edit, EMPTY, forModel, isRewritable, parseUpdate, retidy } from './book'
import { catchUpPrompt, historyPrompt, MODEL, SYSTEM, tidyPrompt, turnPrompt } from './rules'
import { gather, transcript } from './sources'
import { full, glance, line } from './view'
import type { Actions } from './view'

type Engine = EngineInterface

const PANE = 'session-notes'

// Change a shape tag when the stored value's fields change: an older value is
// then read as the initial one instead of being trusted.
const book = atom({ plugin: 'session-notes', key: 'book' } as const, EMPTY, { shape: 'book-1' })
const undoTo = atom({ plugin: 'session-notes', key: 'undo' } as const, null, { shape: 'undo-1' })
const status = atom({ plugin: 'session-notes', key: 'status' } as const, '')
const view = atom({ plugin: 'session-notes', key: 'view' } as const, {
  isNeedsAll: false,
  isKnownOpen: false,
  isDoneShown: false,
} as PaneView)
const selected = atom({ plugin: 'session-notes', key: 'selected' } as const, '')

/** Whether the log already says the line was drawn. */
let isLineDrawn = false

/** One model call at a time, in order. A reload starts the queue over. */
let queue: Promise<unknown> = Promise.resolve()

function enqueue($: Engine, work: () => Promise<unknown>): void {
  queue = queue.then(work, work).catch((error: unknown) => debug($, `failed: ${String(error)}`))
}

async function filePath($: Engine): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  const id = await $.session.id()

  return home === undefined ? undefined : `${home}/.claude/session-notes/${id}.json`
}

async function save($: Engine): Promise<void> {
  const path = await filePath($)

  if (path !== undefined) {
    await $.fs.write(path, JSON.stringify(await read($, book), null, 2))
  }
}

async function load($: Engine): Promise<void> {
  const path = await filePath($)

  if (path === undefined || !(await $.fs.exists(path))) {
    return
  }
  try {
    const saved = JSON.parse(await $.fs.read(path)) as Notebook

    if (Array.isArray(saved.notes)) {
      await update($, book, () => saved)
    }
  } catch {
    // A broken file is left alone; the notepad starts empty.
  }
}

/** Changes the notepad from a press in the pane, then saves it. */
async function change($: Engine, fn: (old: Notebook) => Notebook): Promise<void> {
  await update($, book, fn)
  await save($)
}

async function newest($: Engine, cursor: string | undefined): Promise<SessionMessage[]> {
  if (cursor !== undefined) {
    const after = await $.session.messages({ after: cursor })

    if (Array.isArray(after)) {
      return after
    }
  }
  // No cursor yet, or it fell behind a compaction: read the newest rows.
  const last = await $.session.messages({ last: 30 })

  return Array.isArray(last) ? last : []
}

function lastUuid(messages: readonly SessionMessage[], fallback?: string): string | undefined {
  return messages.findLast(message => message.uuid !== undefined)?.uuid ?? fallback
}

async function ask($: Engine, system: string, prompt: string, maxTokens: number) {
  const request = { model: MODEL, system, prompt, maxTokens, timeoutMs: 120000 }
  const reply = await $.model.complete({ ...request, effort: 'low' })

  if (reply.isAnswered || reply.reason !== 'api-error' || reply.status !== 400) {
    return reply
  }
  // Refused as asked: some models take no effort setting.
  await debug($, 'model refused the request (400); trying again without effort')

  return $.model.complete(request)
}

/** After a turn: let the note-taker update the notepad from what was said. */
async function noteTurn($: Engine): Promise<void> {
  const before = await read($, book)

  if (!before.isOn) {
    return
  }
  const messages = await newest($, before.cursor)

  if (messages.length === 0) {
    return
  }
  await update($, status, () => 'Noting…')
  const reply = await ask($, SYSTEM.turn, turnPrompt(forModel(before), transcript(messages, 60000)), 2048)
  await update($, status, () => '')

  await debug($, `turn: ${messages.length} rows; model ${reply.isAnswered ? `answered ${reply.text.length} chars` : `failed: ${JSON.stringify(reply).slice(0, 300)}`}`)
  if (!reply.isAnswered) {
    await update($, status, () => `Couldn't update: ${reply.reason}`)
    return
  }
  const parsed = parseUpdate(reply.text)

  if (parsed === undefined) {
    return
  }
  const at = await $.clock.now()
  const current = await read($, book)
  const { book: next, added } = apply(current, parsed, 'agent', at)
  const hasChanged = JSON.stringify(next.notes) !== JSON.stringify(current.notes) || next.now !== current.now

  await update($, book, () => ({ ...next, cursor: lastUuid(messages, current.cursor) }))
  if (hasChanged) {
    await update($, undoTo, () => current)
  }
  await save($)

  if (added.length > 0) {
    $.ui.toast(`Noted: ${added.map(note => note.text).join('; ').slice(0, 120)}`)
  }
  // The note-taker is asked to keep about 12; past this, tidy the lot.
  if ((await read($, book)).notes.filter(isRewritable).length > TIDY_AFTER) {
    enqueue($, () => tidy($))
  }
}

/** Notes the note-taker may rewrite before the notepad is tidied unasked. */
const TIDY_AFTER = 15

/** Rewrites the notepad shorter: related notes merged, stale ones dropped. */
async function tidy($: Engine): Promise<void> {
  const before = await read($, book)

  if (before.notes.filter(isRewritable).length === 0) {
    return
  }
  await update($, status, () => 'Tidying…')
  const reply = await ask($, SYSTEM.tidy, tidyPrompt(forModel(before)), 4096)
  await update($, status, () => '')
  await debug($, `tidy: model ${reply.isAnswered ? `answered ${reply.text.length} chars` : `failed: ${reply.reason}`}`)
  const parsed = reply.isAnswered ? parseUpdate(reply.text) : undefined

  // A reply with no notes at all is more likely broken than right: keep the old ones.
  if (parsed === undefined || !parsed.changes.some(change => change.op === 'add')) {
    await update($, status, () => "Couldn't tidy: try again later")
    return
  }
  const current = await read($, book)
  const at = await $.clock.now()
  await update($, book, () => ({ ...retidy(current, parsed, at), cursor: current.cursor }))
  await update($, undoTo, () => current)
  await save($)
  const count = (await read($, book)).notes.filter(note => !note.isDone).length
  $.ui.toast(`Notes tidied: ${count} open notes. Undo is at the bottom of your notes.`)
}

/** Turning on partway: build the notepad from what is already known. */
async function buildFromHistory($: Engine): Promise<void> {
  const rows = await $.session.messages({ last: 4096 })
  const messages = Array.isArray(rows) ? rows : []
  await debug($, `history: ${messages.length} rows${Array.isArray(rows) ? '' : ` (${JSON.stringify(rows).slice(0, 200)})`}`)

  if (messages.length === 0) {
    return
  }
  await update($, status, () => 'Catching up…')
  const sources = await gather($, messages)
  const reply = await ask($, SYSTEM.history, historyPrompt(sources.text), 4096)
  await update($, status, () => '')

  await debug($, `history: sources ${sources.found.join(', ') || 'none'}; model ${reply.isAnswered ? `answered ${reply.text.length} chars` : `failed: ${JSON.stringify(reply).slice(0, 300)}`}`)
  if (!reply.isAnswered) {
    await update($, status, () => `Couldn't catch up: ${reply.reason}`)
    return
  }
  const parsed = parseUpdate(reply.text)

  if (parsed === undefined) {
    return
  }
  const at = await $.clock.now()
  const current = await read($, book)
  const { book: next } = apply(current, parsed, 'history', at)

  await update($, book, () => ({ ...next, cursor: lastUuid(messages) }))
  await update($, undoTo, () => current)
  await save($)
  const from = ['conversation', ...sources.found].join(', ')
  $.ui.toast(`Notes built from ${from}. Check the "from history" ones.`)
}

async function catchUp($: Engine): Promise<void> {
  const rows = await $.session.messages({ last: 40 })
  const messages = Array.isArray(rows) ? rows : []

  await update($, status, () => 'Writing a catch-up…')
  const reply = await ask(
    $,
    SYSTEM.catchUp,
    catchUpPrompt(forModel(await read($, book)), transcript(messages, 40000)),
    400,
  )
  await update($, status, () => '')

  if (reply.isAnswered) {
    const at = await $.clock.now()
    await change($, old => ({ ...old, catchUp: { text: reply.text.trim(), at } }))
  }
}

async function setOn($: Engine, isOn: boolean): Promise<void> {
  const before = await read($, book)
  await change($, old => ({ ...old, isOn }))

  if (isOn && before.notes.length === 0 && before.now === undefined) {
    enqueue($, () => buildFromHistory($))
  }
}

async function undo($: Engine): Promise<void> {
  const back = await read($, undoTo)

  if (back !== null) {
    await change($, old => ({ ...back, isOn: old.isOn, cursor: old.cursor }))
    await update($, undoTo, () => null)
  }
}

function actionsFor($: Engine): Actions {
  return {
    setOn: isOn => void setOn($, isOn),
    catchUp: () => enqueue($, () => catchUp($)),
    tidy: () => enqueue($, () => tidy($)),
    undo: () => void undo($),
    dismissCatchUp: () => void change($, old => ({ ...old, catchUp: undefined })),
    toggle: part => void update($, view, old => ({ ...old, [part]: !old[part] })),
    select: id => void update($, selected, () => id),
    save: (id, text) => {
      void change($, old => edit(old, id, { text }))
      void update($, selected, () => '')
    },
    toggleDone: note => void change($, old => edit(old, note.id, { isDone: !note.isDone })),
    togglePin: note => void change($, old => edit(old, note.id, { isPinned: !note.isPinned })),
    remove: id => void change($, old => edit(old, id, { remove: true })),
    add: text => void $.clock.now().then(at => change($, old => addMine(old, text, at))),
  }
}

/** Opens every note in a pane beside the chat. */
async function openPane($: Engine): Promise<string> {
  const opened = await $.ui.open({ id: PANE, title: 'Notes' })
  const result = opened.isPlaced ? 'placed' : `not placed: ${opened.reason}`
  await debug($, `open: ${result}`)

  return result
}

/** One debug line at a time, so two never overwrite each other. */
let logging: Promise<unknown> = Promise.resolve()

function debug($: Engine, line: string): Promise<unknown> {
  logging = logging.then(() => writeDebug($, line)).catch(() => undefined)

  return logging
}

/** One line per event in ~/.claude/session-notes/debug.log, the newest 200 kept. */
async function writeDebug($: Engine, line: string): Promise<void> {
  const home = await $.env.get('HOME')

  if (home === undefined) {
    return
  }
  const path = `${home}/.claude/session-notes/debug.log`
  const old = (await $.fs.exists(path)) ? await $.fs.read(path) : ''
  const stamp = new Date(await $.clock.now()).toISOString()
  const lines = `${old}${stamp} ${await $.session.id()} ${line}\n`.split('\n').slice(-201)
  await $.fs.write(path, lines.join('\n'))
}

const HELP = 'Usage: /notes [on | off | catch-up | tidy | undo]. With nothing, opens all your notes.'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await load($)

    // Turned on but never built (say, the first build was cut off): build now.
    const saved = await read($, book)
    if (saved.isOn && saved.updatedAt === undefined) {
      enqueue($, () => buildFromHistory($))
    }
    await $.command.register({
      name: 'notes',
      description: 'Session notes: on, off, catch-up, tidy, undo, or open them all',
      argumentHint: '[on|off|catch-up|tidy|undo]',
    })

    // A pane an earlier version left open starts closed: the line opens it.
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
    }

    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)

    if (e.agentId === undefined && e.reason !== 'refusal') {
      enqueue($, () => noteTurn($))
    }

    return done
  })

  on('command.run', { command: 'notes' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'on' || arg === 'off') {
      await setOn($, arg === 'on')

      return { text: `Notes ${arg} for this session.` }
    }
    if (arg === 'catch-up') {
      enqueue($, () => catchUp($))

      return { text: 'Writing a catch-up. Open your notes to read it.' }
    }
    if (arg === 'tidy') {
      enqueue($, () => tidy($))

      return { text: 'Tidying your notes. Undo is at the bottom of your notes.' }
    }
    if (arg === 'undo') {
      await undo($)

      return { text: 'Undid the last notes update.' }
    }
    if (arg !== '') {
      return { text: HELP }
    }
    const pane = await openPane($)

    return { text: pane === 'placed' ? 'Notes opened.' : `Notes ${pane}. ${HELP}` }
  })

  // The line above the message box, in every session: a switch while off.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }
    if (!isLineDrawn) {
      isLineDrawn = true
      void debug($, `line drawn: ${e.surface}, ${e.props.bodyColumns} columns`)
    }

    return line($.ui.resolve(e), await read($, book), await read($, status), e.props.bodyColumns, {
      turnOn: () => void setOn($, true),
      open: () => void openPane($),
    })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const props = {
      book: await read($, book),
      status: await read($, status),
      view: await read($, view),
      selected: await read($, selected),
      hasUndo: (await read($, undoTo)) !== null,
      now: await $.clock.now(),
    }
    const actions = actionsFor($)
    return e.props.placement === 'widget' ? glance(ui, props, actions) : full(ui, props, actions)
  })
}
