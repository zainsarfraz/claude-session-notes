import type { Color, ElementTable, RenderElement } from 'claude-code'

import type { Note, NoteKind, Notebook, PaneView } from '../types'
import { ago, CLOSABLE } from './book'

export type Actions = {
  setOn: (isOn: boolean) => void
  catchUp: () => void
  tidy: () => void
  undo: () => void
  dismissCatchUp: () => void
  toggle: (part: keyof PaneView) => void
  select: (id: string) => void
  save: (id: string, text: string) => void
  toggleDone: (note: Note) => void
  togglePin: (note: Note) => void
  remove: (id: string) => void
  add: (text: string) => void
}

export type Props = {
  book: Notebook
  status: string
  view: PaneView
  selected: string
  hasUndo: boolean
  now: number
}

/** A small coloured word in front of a note, saying what kind it is. */
type Mark = { word: string; color: Color }

/** What waits on the person, most pressing first. */
const NEEDS: readonly [NoteKind, Mark][] = [
  ['to_decide', { word: 'Decide', color: 'warning' }],
  ['reviewer', { word: 'Reviewer', color: 'suggestion' }],
  ['unsure', { word: 'Not sure', color: 'warning' }],
]

/** Everything else worth knowing, in the order it is listed. */
const KNOWN: readonly [NoteKind, Mark][] = [
  ['decided', { word: 'Decided', color: 'success' }],
  ['dead_end', { word: "Didn't work", color: 'error' }],
  ['number', { word: 'Number', color: 'suggestion' }],
  ['sure', { word: 'Sure', color: 'success' }],
  ['in_scope', { word: 'In scope', color: 'subtle' }],
  ['out_of_scope', { word: 'Out of scope', color: 'subtle' }],
  ['answer', { word: 'Answer', color: 'suggestion' }],
  ['term', { word: 'Term', color: 'subtle' }],
  ['requirement', { word: 'Requirement', color: 'subtle' }],
  ['mine', { word: 'Yours', color: 'claude' }],
]

const NEXT: Mark = { word: 'Next', color: 'claude' }
const PINNED: Mark = { word: 'Pinned', color: 'claude' }
const DONE: Mark = { word: 'Done', color: 'subtle' }

const NEEDS_SHOWN = 3

function openNext(book: Notebook): Note[] {
  return book.notes.filter(note => note.kind === 'next' && !note.isDone)
}

function short(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}

/** One line above the message box: where you are and what is next. */
export function line(
  ui: ElementTable,
  book: Notebook,
  status: string,
  columns: number,
  actions: { turnOn: () => void; open: () => void },
): RenderElement {
  const { Box, Text, Button } = ui

  if (!book.isOn) {
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Text dimColor>Notes are off</Text>
        <Button key="line-on" label="Turn on" onPress={actions.turnOn} />
      </Box>
    )
  }

  const next = openNext(book)[0]?.text
  const toDecide = book.notes.filter(note => note.kind === 'to_decide' && !note.isDone).length
  const tail = toDecide > 0 ? `  ·  ${toDecide} to decide` : ''
  // A failed update is worth the line; a running one shows only until there is a "now".
  const isNews = status.startsWith("Couldn't") || book.now === undefined
  const now = isNews && status !== '' ? status : `Now: ${book.now ?? 'nothing noted yet'}`
  const room = Math.max(30, columns - tail.length - 4)
  const nowRoom = next === undefined ? room : Math.max(room - next.length - 11, Math.floor(room * 0.55))
  const shownNow = short(now, nowRoom)
  const nextRoom = room - shownNow.length - 11

  return (
    <Button key="line-open" plain onPress={actions.open}>
      {shownNow}
      <Text dimColor>
        {next !== undefined && nextRoom > 8 ? `  ·  Next: ${short(next, nextRoom)}` : ''}
        {tail}
      </Text>
    </Button>
  )
}

/** The small form of a minimized pane: read at a glance. */
export function glance(ui: ElementTable, props: Props, actions: Actions): RenderElement {
  const { Box, Text, Button } = ui
  const { book, status, now } = props

  if (!book.isOn) {
    return (
      <Box flexDirection="column" gap="xs">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text weight="medium">Notes</Text>
          <Text dimColor>off</Text>
        </Box>
        <Text dimColor size="footnote">
          Off for this session. Turn on with /notes on.
        </Text>
        <Button key="on" label="Turn on" onPress={() => actions.setOn(true)} />
      </Box>
    )
  }

  const next = openNext(book).slice(0, 3)
  const toDecide = book.notes.filter(note => note.kind === 'to_decide' && !note.isDone).length

  return (
    <Box flexDirection="column" gap="xs">
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text weight="medium">Notes</Text>
        <Text dimColor size="caption">
          {status !== '' ? status : ago(book.updatedAt, now)}
        </Text>
      </Box>
      <Text dimColor size="caption">Now</Text>
      <Text maxLines={3}>{book.now ?? 'Nothing noted yet.'}</Text>
      {next.length > 0 && <Text dimColor size="caption">Next</Text>}
      {next.map(note => (
        <Text maxLines={2}>• {note.text}</Text>
      ))}
      {toDecide > 0 && (
        <Text dimColor size="footnote">
          {toDecide} to decide
        </Text>
      )}
    </Box>
  )
}

/** One note: its full text, and a More button that opens its reason and controls. */
function row(ui: ElementTable, note: Note, props: Props, actions: Actions, mark?: Mark): RenderElement {
  const { Box, Text, Button, Input } = ui
  const isSelected = props.selected === note.id

  return (
    <Box key={`row-${note.id}`} flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="flex-start">
        <Box flexGrow={1} flexShrink={1}>
          <Text>
            {mark !== undefined ? (
              <Text size="caption" weight="semibold" color={mark.color}>
                {mark.word.toUpperCase()}{'  '}
              </Text>
            ) : (
              ''
            )}
            {note.text}
          </Text>
        </Box>
        <Button
          key={`n-${note.id}`}
          plain
          dimColor
          label={isSelected ? 'Less' : 'More'}
          onPress={() => actions.select(isSelected ? '' : note.id)}
        />
      </Box>
      {isSelected && (
        <Box flexDirection="column" gap="xs" paddingLeft={2}>
          {note.why && <Text dimColor>Why: {note.why}</Text>}
          {note.link && <Text dimColor>{note.link}</Text>}
          <Input
            key={`edit-${note.id}`}
            value={note.text}
            submitLabel="Save"
            onSubmit={text => actions.save(note.id, text)}
          />
          <Box flexDirection="row" gap="sm">
            {CLOSABLE.has(note.kind) && (
              <Button
                key={`done-${note.id}`}
                label={note.isDone ? 'Reopen' : 'Done'}
                onPress={() => actions.toggleDone(note)}
              />
            )}
            <Button
              key={`pin-${note.id}`}
              label={note.isPinned ? 'Unpin' : 'Pin'}
              onPress={() => actions.togglePin(note)}
            />
            <Button key={`del-${note.id}`} label="Delete" onPress={() => actions.remove(note.id)} />
          </Box>
        </Box>
      )}
    </Box>
  )
}

/** One group: a rounded box in its colour, with its name on top. */
function card(
  ui: ElementTable,
  key: string,
  color: Color,
  top: RenderElement,
  children: readonly (RenderElement | null | false | undefined)[],
): RenderElement {
  const { Box } = ui

  return (
    <Box key={key} flexDirection="column" gap="xs" borderStyle="round" borderColor={color} paddingX={2} paddingY={1}>
      {top}
      {children}
    </Box>
  )
}

/** A group's name and, on the right, how many notes it holds. */
function title(ui: ElementTable, text: string, color: Color, count?: string): RenderElement {
  const { Box, Text } = ui

  return (
    <Box flexDirection="row" justifyContent="space-between" alignItems="center">
      <Text size="footnote" weight="semibold" color={color}>
        {text}
      </Text>
      {count !== undefined && (
        <Text size="caption" dimColor>
          {count}
        </Text>
      )}
    </Box>
  )
}

/**
 * The full pane, in reading order: where you are, what needs you, then the
 * rest folded under "Good to know".
 */
export function full(ui: ElementTable, props: Props, actions: Actions): RenderElement {
  const { Box, Text, Button, Input } = ui
  const { book, status, view, hasUndo, now } = props

  if (!book.isOn) {
    return (
      <Box flexDirection="column" gap="sm">
        <Text weight="medium">Notes are off for this session</Text>
        <Text dimColor>
          Turn them on and Claude keeps a short notepad as you work: where you are, what's next, and
          what was decided. Turning on partway builds the notepad from the conversation so far.
        </Text>
        <Button key="on" variant="primary" label="Turn on" onPress={() => actions.setOn(true)} />
      </Box>
    )
  }

  const open = book.notes.filter(note => !note.isDone)
  const next = open.filter(note => note.kind === 'next')
  const pinned = open.filter(note => note.isPinned && note.kind !== 'next')
  const needs = NEEDS.flatMap(([kind, mark]) =>
    open.filter(note => note.kind === kind && !note.isPinned).map(note => [note, mark] as const),
  )
  const shownNeeds = view.isNeedsAll ? needs : needs.slice(0, NEEDS_SHOWN)
  const known = KNOWN.flatMap(([kind, mark]) =>
    open.filter(note => note.kind === kind && !note.isPinned).map(note => [note, mark] as const),
  )
  const done = book.notes.filter(note => note.isDone)

  return (
    <Box flexDirection="column" gap="sm">
      <Box flexDirection="column" gap="xs">
        <Text size="heading" weight="semibold">
          {book.title ?? 'Notes'}
        </Text>
        {book.goal && (
          <Text size="footnote" dimColor>
            {book.goal}
          </Text>
        )}
        <Box flexDirection="row" gap="sm" alignItems="center">
          <Button key="catch-up" label="Catch me up" onPress={actions.catchUp} />
          <Button key="tidy" label="Tidy" onPress={actions.tidy} />
          <Text size="caption" dimColor>
            {status !== '' ? status : `Updated ${ago(book.updatedAt, now)}`}
          </Text>
        </Box>
      </Box>

      {book.catchUp &&
        card(ui, 'catch-up-card', 'suggestion', title(ui, 'Catch up', 'suggestion'), [
          ...book.catchUp.text.split('\n').map(text => <Text>{text}</Text>),
          <Button key="dismiss-catch-up" plain dimColor label="Dismiss" onPress={actions.dismissCatchUp} />,
        ])}

      {card(ui, 'where', 'claude', title(ui, 'Where you are', 'claude'), [
        <Text weight="medium">{book.now ?? 'Nothing noted yet.'}</Text>,
        ...next.map(note => row(ui, note, props, actions, NEXT)),
        ...pinned.map(note => row(ui, note, props, actions, PINNED)),
      ])}

      {needs.length > 0 &&
        card(ui, 'needs', 'warning', title(ui, 'Needs you', 'warning', String(needs.length)), [
          ...shownNeeds.map(([note, mark]) => row(ui, note, props, actions, mark)),
          needs.length > NEEDS_SHOWN && (
            <Button
              key="needs-all"
              plain
              dimColor
              label={view.isNeedsAll ? 'Show fewer' : `Show ${needs.length - NEEDS_SHOWN} more`}
              onPress={() => actions.toggle('isNeedsAll')}
            />
          ),
        ])}

      {card(
        ui,
        'known-card',
        'subtle',
        <Button key="known" plain onPress={() => actions.toggle('isKnownOpen')}>
          <Text size="footnote" weight="semibold">
            {view.isKnownOpen ? '▾' : '▸'} Good to know
          </Text>
          <Text size="caption" dimColor>
            {' '}({known.length})
          </Text>
        </Button>,
        view.isKnownOpen
          ? [
              ...known.map(([note, mark]) => row(ui, note, props, actions, mark)),
              done.length > 0 && (
                <Button
                  key="done-shown"
                  plain
                  dimColor
                  label={view.isDoneShown ? 'Hide done' : `Show done (${done.length})`}
                  onPress={() => actions.toggle('isDoneShown')}
                />
              ),
              ...(view.isDoneShown ? done.map(note => row(ui, note, props, actions, DONE)) : []),
            ]
          : [],
      )}

      <Input
        key="add"
        placeholder="Add a note in your words"
        submitLabel="Add"
        onSubmit={text => actions.add(text)}
      />
      <Box flexDirection="row" gap="sm">
        {hasUndo && <Button key="undo" plain dimColor label="Undo last update" onPress={actions.undo} />}
        <Button key="off" plain dimColor label="Turn off" onPress={() => actions.setOn(false)} />
      </Box>
    </Box>
  )
}
