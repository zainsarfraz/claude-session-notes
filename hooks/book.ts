import type { Note, NoteBy, NoteKind, Notebook } from '../types'

export const KINDS: readonly NoteKind[] = [
  'next',
  'reviewer',
  'decided',
  'to_decide',
  'sure',
  'unsure',
  'number',
  'in_scope',
  'out_of_scope',
  'dead_end',
  'answer',
  'term',
  'requirement',
  'mine',
]

/** Kinds that close when finished: a step, a question, a requirement. */
export const CLOSABLE: ReadonlySet<NoteKind> = new Set([
  'next',
  'to_decide',
  'unsure',
  'requirement',
])

export const EMPTY: Notebook = { isOn: false, notes: [] }

export type Change = {
  op: 'add' | 'update' | 'done' | 'remove'
  id: string | null
  kind: NoteKind | null
  text: string | null
  why: string | null
  link: string | null
}

export type Update = {
  now: string | null
  title: string | null
  goal: string | null
  changes: Change[]
}

const MAX_NOTES = 120

export function newId(): string {
  return crypto.randomUUID().slice(0, 8)
}

function clean(text: string | null | undefined): string | undefined {
  const one = (text ?? '').replace(/\s+/g, ' ').trim()

  return one === '' ? undefined : one.slice(0, 400)
}

function isKind(kind: unknown): kind is NoteKind {
  return typeof kind === 'string' && (KINDS as readonly string[]).includes(kind)
}

/** Applies a note-taker update. Unknown ids and kinds are skipped, never thrown. */
export function apply(book: Notebook, update: Update, by: NoteBy, at: number): {
  book: Notebook
  added: Note[]
} {
  let notes = [...book.notes]
  const added: Note[] = []

  for (const change of update.changes ?? []) {
    const index = notes.findIndex(note => note.id === change.id)
    const text = clean(change.text)

    if (change.op === 'add' && text !== undefined && isKind(change.kind) && change.kind !== 'mine') {
      const isDuplicate = notes.some(
        note => note.kind === change.kind && note.text.toLowerCase() === text.toLowerCase(),
      )

      if (!isDuplicate) {
        const note: Note = {
          id: newId(),
          kind: change.kind,
          text,
          why: clean(change.why),
          link: clean(change.link),
          by,
          at,
        }
        notes.push(note)
        added.push(note)
      }
      continue
    }

    if (index === -1) {
      continue
    }

    const old = notes[index]!

    if (change.op === 'remove' && old.by !== 'you') {
      notes = notes.filter(note => note.id !== old.id)
    } else if (change.op === 'done') {
      notes[index] = { ...old, isDone: true }
    } else if (change.op === 'update' && old.by !== 'you') {
      notes[index] = {
        ...old,
        kind: isKind(change.kind) ? change.kind : old.kind,
        text: text ?? old.text,
        why: clean(change.why) ?? old.why,
        link: clean(change.link) ?? old.link,
        at,
      }
    }
  }

  if (notes.length > MAX_NOTES) {
    const keep = notes.filter(note => note.isPinned || !note.isDone)
    notes = keep.slice(-MAX_NOTES)
  }

  return {
    book: {
      ...book,
      now: clean(update.now) ?? book.now,
      title: clean(update.title) ?? book.title,
      goal: clean(update.goal) ?? book.goal,
      notes,
      updatedAt: at,
      lastAdded: added.at(-1)?.text ?? book.lastAdded,
    },
    added,
  }
}

/** Open notes the note-taker may rewrite: not yours, not pinned, not done. */
export function isRewritable(note: Note): boolean {
  return note.by !== 'you' && !note.isPinned && !note.isDone
}

/**
 * Replaces the rewritable notes with a tidied set. Your own, pinned and done
 * notes stay as they are; only "add" changes are read from the update.
 */
export function retidy(book: Notebook, update: Update, at: number): Notebook {
  const kept = { ...book, notes: book.notes.filter(note => !isRewritable(note)) }
  const adds = update.changes.filter(change => change.op === 'add')

  return apply(kept, { ...update, changes: adds }, 'agent', at).book
}

/** Edits a person makes in the pane. */
export function edit(
  book: Notebook,
  id: string,
  change: { text?: string; isDone?: boolean; isPinned?: boolean; remove?: true },
): Notebook {
  if (change.remove) {
    return { ...book, notes: book.notes.filter(note => note.id !== id) }
  }

  return {
    ...book,
    notes: book.notes.map(note => {
      if (note.id !== id) {
        return note
      }
      const text = clean(change.text)

      // A note the person rewrote is theirs: the note-taker no longer edits it.
      return {
        ...note,
        text: text ?? note.text,
        by: text !== undefined ? 'you' : note.by,
        isDone: change.isDone ?? note.isDone,
        isPinned: change.isPinned ?? note.isPinned,
      }
    }),
  }
}

export function addMine(book: Notebook, text: string, at: number): Notebook {
  const one = clean(text)

  if (one === undefined) {
    return book
  }

  return {
    ...book,
    notes: [...book.notes, { id: newId(), kind: 'mine', text: one, by: 'you', at }],
    updatedAt: at,
  }
}

/** The notepad as the note-taker reads it: one line per note, with its id. */
export function forModel(book: Notebook): string {
  const lines = [
    `title: ${book.title ?? '(none)'}`,
    `goal: ${book.goal ?? '(none)'}`,
    `now: ${book.now ?? '(none)'}`,
  ]

  for (const note of book.notes) {
    const state = note.isDone ? ' [done]' : ''
    const owner = note.by === 'you' ? ' [written by the person: do not edit]' : ''
    const pin = note.isPinned ? ' [pinned]' : ''
    const why = note.why ? ` (why: ${note.why})` : ''
    lines.push(`- ${note.id} ${note.kind}${state}${owner}${pin}: ${note.text}${why}`)
  }

  return lines.join('\n')
}

/** Parses the note-taker's JSON reply; anything malformed becomes no change. */
export function parseUpdate(text: string): Update | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')

  if (start === -1 || end <= start) {
    return undefined
  }

  try {
    const value = JSON.parse(text.slice(start, end + 1)) as Partial<Update>

    return {
      now: typeof value.now === 'string' ? value.now : null,
      title: typeof value.title === 'string' ? value.title : null,
      goal: typeof value.goal === 'string' ? value.goal : null,
      changes: Array.isArray(value.changes) ? value.changes : [],
    }
  } catch {
    return undefined
  }
}

export function ago(at: number | undefined, now: number): string {
  if (at === undefined) {
    return 'not yet'
  }
  const minutes = Math.round((now - at) / 60000)

  if (minutes < 1) {
    return 'just now'
  }
  if (minutes < 60) {
    return `${minutes} min ago`
  }
  const hours = Math.round(minutes / 60)

  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`
}
