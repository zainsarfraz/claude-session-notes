import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionMessage, UiPane } from 'claude-code'

import { apply, edit, EMPTY, forModel, parseUpdate } from '../hooks/book'
import { transcript } from '../hooks/sources'

const PANE = {
  plugin: 'session-notes',
  component: 'Pane',
  requestId: 'session-notes',
} as const

function paneProps(placement: 'widget' | 'dock') {
  return {
    title: 'Notes',
    isFocused: false,
    bodyColumns: 60,
    placement,
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  } as const
}

const ROWS = [
  { role: 'user', text: 'Alex wants us to test before proposing. What is a backfill?', toolUses: [], uuid: 'u1' },
  { role: 'assistant', text: 'A backfill fills old rows. Issues went from 15 to 6.', toolUses: [], uuid: 'a1' },
] as const

const REPLY = JSON.stringify({
  now: 'Fixing the date fallback; 9 of 15 flags checked.',
  title: 'Checkout bug fixes',
  goal: 'Fix the real flags and re-run.',
  changes: [
    { op: 'add', id: null, kind: 'reviewer', text: 'Alex: test before proposing', why: 'an approval that fails later is worse', link: null },
    { op: 'add', id: null, kind: 'number', text: 'Issues 15 -> 6 after fix', why: null, link: null },
    { op: 'add', id: null, kind: 'next', text: 'Re-run case 7', why: null, link: null },
  ],
})

/** The world the mod needs beneath it: a home, a session, files and a model. */
function world(on: On, files: Map<string, string>, messages: SessionMessage[] = ROWS as unknown as SessionMessage[], panes: UiPane[] = [], calls: string[] = []) {
  mock.env(on, { HOME: '/home/test' })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.messages', () => ({ value: messages }))
  on('fs.exists', (_, e) => ({ value: files.has(String(e.path)) }))
  on('fs.read', (_, e) => {
    const text = files.get(String(e.path))

    return text === undefined ? { deny: 'missing' } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: 'not here', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('command.register', () => ({ value: { command: 'notes' } }))
  on('ui.open', (_, e) => {
    calls.push(`open ${e.placement}`)

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: panes }))
  on('ui.close', () => {
    calls.push('close')

    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('model.complete', () => ({
    value: { isAnswered: true, text: REPLY, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))

  return clock
}

const FILE = '/home/test/.claude/session-notes/sess-1.json'

test('notes start off, and turning on builds notes from the session so far', async ($, on) => {
  const files = new Map<string, string>()
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  const card = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('widget') })
  expect((await card.find({ type: 'Text', text: /Off for this session/ }))?.text).toBeDefined()

  await card.press({ key: 'on' })
  await card.unmount()

  const saved = JSON.parse(files.get(FILE) ?? '{}')
  expect(saved.isOn).toBe(true)
  expect(saved.now).toBe('Fixing the date fallback; 9 of 15 flags checked.')
  expect(saved.notes.length).toBe(3)
  expect(saved.notes[0].by).toBe('history')
  expect(saved.cursor).toBe('a1')

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('dock') })
  expect((await pane.find({ type: 'Text', text: 'Checkout bug fixes' }))?.text).toBeDefined()
  expect((await pane.find({ type: 'Text', text: /Re-run case 7/ }))).toBeDefined()
  await pane.unmount()
})

test('a note can be ticked off, pinned and edited in the pane', async ($, on) => {
  const files = new Map<string, string>()
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  const card = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('widget') })
  await card.press({ key: 'on' })
  await card.unmount()

  const id = JSON.parse(files.get(FILE)!).notes.find((n: { kind: string }) => n.kind === 'next').id
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('dock') })
  await pane.press({ key: `n-${id}` })
  await pane.press({ key: `pin-${id}` })
  await pane.input({ key: `edit-${id}`, text: 'Re-run case 7 and 9' })
  let note = JSON.parse(files.get(FILE)!).notes.find((n: { id: string }) => n.id === id)
  expect(note.isPinned).toBe(true)
  expect(note.text).toBe('Re-run case 7 and 9')
  expect(note.by).toBe('you')

  // A ticked-off note leaves the open list for the Done filter.
  await pane.press({ key: `n-${id}` })
  await pane.press({ key: `done-${id}` })
  note = JSON.parse(files.get(FILE)!).notes.find((n: { id: string }) => n.id === id)
  expect(note.isDone).toBe(true)
  expect(await pane.find({ type: 'Button', key: `n-${id}` })).toBeUndefined()
  await pane.press({ key: 'known' })
  await pane.press({ key: 'done-shown' })
  expect(await pane.find({ type: 'Button', key: `n-${id}` })).toBeDefined()

  await pane.input({ key: 'add', text: 'Ask Jordan about the retry limit' })
  expect(JSON.parse(files.get(FILE)!).notes.at(-1).kind).toBe('mine')
  await pane.unmount()
})

test('after a turn, the note-taker updates the notepad', async ($, on) => {
  const files = new Map([[FILE, JSON.stringify({ ...EMPTY, isOn: true, now: 'Old state', cursor: 'a0', updatedAt: 1 })]])
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  // The note-taker runs after the turn returns: give its queued work room to finish.
  for (let i = 0; i < 20000 && JSON.parse(files.get(FILE)!).cursor !== 'a1'; i++) {
    await Promise.resolve()
  }

  const saved = JSON.parse(files.get(FILE)!)
  expect(saved.now).toBe('Fixing the date fallback; 9 of 15 flags checked.')
  expect(saved.notes.map((n: { kind: string }) => n.kind)).toEqual(['reviewer', 'number', 'next'])
  expect(saved.notes[0].by).toBe('agent')
  expect(saved.cursor).toBe('a1')
})

test('notes turned on but never built are built when the session starts', async ($, on) => {
  const files = new Map([[FILE, JSON.stringify({ ...EMPTY, isOn: true })]])
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 20000 && JSON.parse(files.get(FILE)!).cursor !== 'a1'; i++) {
    await Promise.resolve()
  }

  expect(JSON.parse(files.get(FILE)!).notes.length).toBe(3)
})

function bandProps(bodyColumns: number) {
  return {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  } as const
}

const BAND = { plugin: 'session-notes', component: 'AbovePrompt', requestId: 'session-notes' } as const

test('the line above the message box turns notes on, then opens them', async ($, on) => {
  const calls: string[] = []
  const files = new Map<string, string>()
  world(on, files, undefined, [], calls)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  expect(calls).toEqual([])

  const band = await $.ui.mount({ ...BAND, surface: 'desktop', props: bandProps(100) })
  expect((await band.find({ type: 'Text', text: /Notes are off/ }))?.text).toBeDefined()
  await band.press({ key: 'line-on' })
  expect(JSON.parse(files.get(FILE)!).isOn).toBe(true)

  const text = (await band.find({ type: 'Button', key: 'line-open' }))?.text ?? ''
  expect(text).toContain('Now: Fixing the date fallback')
  expect(text).toContain('Next: Re-run case 7')
  expect(text.length <= 100).toBe(true)
  await band.press({ key: 'line-open' })
  expect(calls).toEqual(['open undefined'])
  await band.unmount()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const narrow = await $.ui.mount({ ...BAND, surface, props: bandProps(45) })
    expect(((await narrow.find({ type: 'Button', key: 'line-open' }))?.text ?? '').length <= 45).toBe(true)
    await narrow.unmount()
  }
})

test('the pane reads in order: where you are, what needs you, then the rest folded', async ($, on) => {
  const notes = [
    ['next', 'Re-run case 7'],
    ['to_decide', 'Pick option 1, 2 or 3'],
    ['reviewer', 'Alex asks if the two passes should be separate'],
    ['unsure', 'Scanned pages may differ'],
    ['unsure', 'Samples are thin'],
    ['decided', 'Label every page with a fixed type list'],
    ['number', 'Issues 15 -> 6 after fix'],
  ].map(([kind, text], i) => ({ id: `n${i}`, kind, text, by: 'agent', at: i, why: i === 1 ? 'cheapest to run' : undefined }))
  const files = new Map([[FILE, JSON.stringify({ ...EMPTY, isOn: true, now: 'Test still running.', notes, updatedAt: 1 })]])
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('dock') })

  const texts = (await pane.findAll({ type: 'Text' })).map(found => found.text)
  const at = (pattern: RegExp) => texts.findIndex(text => pattern.test(text))
  expect(at(/^Where you are$/) < at(/Test still running/)).toBe(true)
  expect(at(/Test still running/) < at(/^Needs you$/)).toBe(true)
  expect(at(/^Needs you$/) < at(/Pick option 1, 2 or 3/)).toBe(true)

  // Three needs show, the fourth waits behind "Show 1 more"; the rest is folded.
  expect(at(/Samples are thin/)).toBe(-1)
  expect(at(/fixed type list/)).toBe(-1)
  expect((await pane.find({ type: 'Button', key: 'known' }))?.text).toContain('Good to know (2)')
  await pane.press({ key: 'needs-all' })
  await pane.press({ key: 'known' })
  const opened = (await pane.findAll({ type: 'Text' })).map(found => found.text)
  expect(opened.some(text => /Samples are thin/.test(text))).toBe(true)
  expect(opened.some(text => /fixed type list/.test(text))).toBe(true)

  // The coloured cards draw on the other surfaces too, folded parts open.
  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    const other = await $.ui.mount({ ...PANE, surface, props: paneProps('dock') })
    expect(await other.find({ type: 'Text', text: /Test still running/ })).toBeDefined()
    expect(await other.find({ type: 'Text', text: /fixed type list/ })).toBeDefined()
    await other.unmount()
  }

  // The reason shows only once the note is opened.
  expect(opened.some(text => /cheapest to run/.test(text))).toBe(false)
  await pane.press({ key: 'n-n1' })
  expect((await pane.find({ type: 'Text', text: /Why: cheapest to run/ }))).toBeDefined()
  await pane.unmount()
})

test('Tidy rewrites the open notes but keeps yours, pinned and done ones', async ($, on) => {
  const notes = [
    { id: 'a1', kind: 'sure', text: 'Old point one', by: 'agent', at: 1 },
    { id: 'a2', kind: 'sure', text: 'Old point two, same topic', by: 'history', at: 2 },
    { id: 'y1', kind: 'mine', text: 'My own note', by: 'you', at: 3 },
    { id: 'p1', kind: 'decided', text: 'Pinned decision', by: 'agent', at: 4, isPinned: true },
    { id: 'd1', kind: 'next', text: 'Finished step', by: 'agent', at: 5, isDone: true },
  ]
  const files = new Map([[FILE, JSON.stringify({ ...EMPTY, isOn: true, now: 'Old', notes, updatedAt: 1 })]])
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('dock') })
  await pane.press({ key: 'tidy' })

  const saved = JSON.parse(files.get(FILE)!)
  const texts = saved.notes.map((n: { text: string }) => n.text)
  expect(texts).toContain('My own note')
  expect(texts).toContain('Pinned decision')
  expect(texts).toContain('Finished step')
  expect(texts.some((t: string) => t.startsWith('Old point'))).toBe(false)
  expect(texts).toContain('Re-run case 7')
  expect(saved.now).toBe('Fixing the date fallback; 9 of 15 flags checked.')

  // Undo brings the old notes back.
  await pane.press({ key: 'undo' })
  expect(JSON.parse(files.get(FILE)!).notes.map((n: { id: string }) => n.id)).toEqual(['a1', 'a2', 'y1', 'p1', 'd1'])
  await pane.unmount()
})

test('notes load back from disk when a session resumes', async ($, on) => {
  const files = new Map([[FILE, JSON.stringify({ ...EMPTY, isOn: true, now: 'Waiting on Alex', updatedAt: 1 })]])
  world(on, files)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  const card = await $.ui.mount({ ...PANE, surface: 'desktop', props: paneProps('widget') })
  expect((await card.find({ type: 'Text', text: 'Waiting on Alex' }))?.text).toBe('Waiting on Alex')
  await card.unmount()
})

test('the pane draws on every surface', async ($, on) => {
  world(on, new Map())
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    for (const placement of ['widget', 'dock'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface, props: paneProps(placement) })
      expect(await ui.find({ type: 'Button', key: 'on' })).toBeDefined()
      await ui.unmount()
    }
  }
})

test('apply: adds, ticks off, skips duplicates and never edits your notes', () => {
  const start = apply(EMPTY, parseUpdate(REPLY)!, 'agent', 1).book
  const next = start.notes.find(note => note.kind === 'next')!
  const mine = edit(start, next.id, { text: 'My own wording' })

  const later = apply(
    mine,
    {
      now: null,
      title: null,
      goal: null,
      changes: [
        { op: 'update', id: next.id, kind: null, text: 'Agent rewrite', why: null, link: null },
        { op: 'done', id: next.id, kind: null, text: null, why: null, link: null },
        { op: 'add', id: null, kind: 'number', text: 'issues 15 -> 6 after fix', why: null, link: null },
        { op: 'add', id: null, kind: 'mine', text: 'posing as yours', why: null, link: null },
        { op: 'remove', id: 'nope', kind: null, text: null, why: null, link: null },
      ],
    },
    'agent',
    2,
  ).book

  const after = later.notes.find(note => note.id === next.id)!
  expect(after.text).toBe('My own wording')
  expect(after.isDone).toBe(true)
  expect(later.notes.filter(note => note.kind === 'number').length).toBe(1)
  expect(later.notes.some(note => note.kind === 'mine')).toBe(false)
  expect(later.now).toBe('Fixing the date fallback; 9 of 15 flags checked.')
  expect(forModel(later)).toContain('[written by the person: do not edit]')
})

test('parseUpdate and transcript handle rough input', () => {
  expect(parseUpdate('no json here')).toBeUndefined()
  expect(parseUpdate('Sure: {"now": "x", "changes": "bad"}')?.changes).toEqual([])

  const text = transcript(
    [
      { role: 'user', text: '<system-reminder>hidden</system-reminder>hello', toolUses: [] },
      { role: 'assistant', text: 'hi', toolUses: [{ tool_use_id: 't', tool: 'Bash', input: {} }] },
    ],
    1000,
  )
  expect(text).toBe('PERSON: hello\nAGENT: hi\n(agent used: Bash)')
})
