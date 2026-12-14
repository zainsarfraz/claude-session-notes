import type { ElementTable, RenderElement } from 'claude-code'

import type { Filter, Note, NoteKind, Notebook } from '../types'
import { ago, CLOSABLE, LABELS } from './book'

export type Actions = {
  setOn: (isOn: boolean) => void
  catchUp: () => void
  undo: () => void
  dismissCatchUp: () => void
  setFilter: (filter: Filter) => void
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
  filter: Filter
  selected: string
  hasUndo: boolean
  now: number
}

/** The order sections show in, after Now and Next. */
const ORDER: readonly NoteKind[] = [
  'reviewer',
  'to_decide',
  'unsure',
  'sure',
  'decided',
  'number',
  'in_scope',
  'out_of_scope',
  'dead_end',
  'answer',
  'term',
  'requirement',
  'mine',
]

const FILTERS: Record<Filter, (note: Note) => boolean> = {
  all: note => !note.isDone,
  decisions: note => !note.isDone && (note.kind === 'decided' || note.kind === 'to_decide'),
  questions: note =>
    !note.isDone && ['to_decide', 'unsure', 'answer', 'reviewer'].includes(note.kind),
  done: note => note.isDone === true,
}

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

function row(ui: ElementTable, note: Note, props: Props, actions: Actions): RenderElement {
  const { Box, Text, Button, Input } = ui
  const isSelected = props.selected === note.id
  const mark = note.isDone ? '✓ ' : note.isPinned ? '📌 ' : ''
  const owner = note.by === 'you' ? ' · you' : note.by === 'history' ? ' · from history' : ''

  return (
    <Box key={`row-${note.id}`} flexDirection="column">
      <Button key={`n-${note.id}`} plain onPress={() => actions.select(isSelected ? '' : note.id)}>
        {mark}
        {note.text}
        {note.why ? <Text dimColor> because {note.why}</Text> : ''}
        <Text dimColor>{owner}</Text>
      </Button>
      {isSelected && (
        <Box flexDirection="column" gap="xs" paddingLeft={2}>
          {note.link && <Text dimColor size="footnote">{note.link}</Text>}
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

function section(
  ui: ElementTable,
  title: string,
  notes: readonly Note[],
  props: Props,
  actions: Actions,
): RenderElement | null {
  const { Box, Text } = ui

  if (notes.length === 0) {
    return null
  }

  return (
    <Box key={`s-${title}`} flexDirection="column" marginTop={1}>
      <Text dimColor size="caption">
        {title}
      </Text>
      {notes.map(note => row(ui, note, props, actions))}
    </Box>
  )
}

/** The full pane beside the chat. */
export function full(ui: ElementTable, props: Props, actions: Actions): RenderElement {
  const { Box, Text, Button, Input, Select } = ui
  const { book, status, filter, hasUndo, now } = props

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

  const visible = book.notes.filter(FILTERS[filter])
  const pinned = visible.filter(note => note.isPinned)
  const rest = visible.filter(note => !note.isPinned)
  const next = filter === 'all' ? rest.filter(note => note.kind === 'next') : []
  const sections =
    filter === 'done'
      ? [section(ui, 'Done', rest, props, actions)]
      : ORDER.map(kind =>
          section(
            ui,
            LABELS[kind],
            rest.filter(note => note.kind === kind),
            props,
            actions,
          ),
        )

  return (
    <Box flexDirection="column" gap="xs">
      <Text weight="medium">{book.title ?? 'Notes'}</Text>
      {book.goal && <Text dimColor>Goal: {book.goal}</Text>}
      <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
        <Button key="catch-up" label="Catch me up" onPress={actions.catchUp} />
        {hasUndo && <Button key="undo" label="Undo last update" onPress={actions.undo} />}
        <Button key="off" label="Turn off" onPress={() => actions.setOn(false)} />
        <Text dimColor size="footnote">
          {status !== '' ? status : `Updated ${ago(book.updatedAt, now)}`}
        </Text>
      </Box>
      {book.catchUp && (
        <Box flexDirection="column" borderStyle="round" padding={1} marginTop={1}>
          {book.catchUp.text.split('\n').map(line => (
            <Text>{line}</Text>
          ))}
          <Button key="dismiss-catch-up" plain dimColor label="Dismiss" onPress={actions.dismissCatchUp} />
        </Box>
      )}
      <Box flexDirection="column" marginTop={1}>
        <Text dimColor size="caption">Now</Text>
        <Text>{book.now ?? 'Nothing noted yet.'}</Text>
      </Box>
      {section(ui, 'Pinned', pinned, props, actions)}
      {section(ui, 'Next', next, props, actions)}
      <Box marginTop={1}>
        <Select
          key="filter"
          value={filter}
          options={[
            { value: 'all', label: 'All open notes' },
            { value: 'decisions', label: 'Decisions' },
            { value: 'questions', label: 'Questions' },
            { value: 'done', label: 'Done' },
          ]}
          onSelect={value => actions.setFilter(value as Filter)}
        />
      </Box>
      {sections}
      <Box marginTop={1}>
        <Input
          key="add"
          placeholder="Add a note in your words"
          submitLabel="Add"
          onSubmit={text => actions.add(text)}
        />
      </Box>
    </Box>
  )
}
