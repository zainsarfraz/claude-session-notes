export type NoteKind =
  | 'next'
  | 'reviewer'
  | 'decided'
  | 'to_decide'
  | 'sure'
  | 'unsure'
  | 'number'
  | 'in_scope'
  | 'out_of_scope'
  | 'dead_end'
  | 'answer'
  | 'term'
  | 'requirement'
  | 'mine'

export type NoteBy = 'agent' | 'you' | 'history'

export type Note = {
  id: string
  kind: NoteKind
  text: string
  why?: string
  link?: string
  isDone?: boolean
  isPinned?: boolean
  by: NoteBy
  at: number
}

export type Notebook = {
  isOn: boolean
  title?: string
  goal?: string
  now?: string
  notes: Note[]
  cursor?: string
  updatedAt?: number
  catchUp?: { text: string; at: number }
  lastAdded?: string
}

export type Filter = 'all' | 'decisions' | 'questions' | 'done'

declare module 'claude-code' {
  interface PluginState {
    'session-notes': {
      book: Shaped<Notebook>
      undo: Shaped<Notebook | null>
      status: string
      filter: Filter
      selected: string
    }
  }
}
