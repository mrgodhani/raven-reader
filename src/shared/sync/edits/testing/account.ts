// A small account to play named sequences on, for the tests of the queue's rules. Test-only.
import { MANAGE_RULES } from '../../services'
import type { SyncService } from '../../../types'
import { markSending, nextEdit, settleAnswer, settleList, type EditAnswer } from '../settle'
import {
  listedFolder,
  type Edit,
  type FolderRef,
  type ListedFeed,
  type RemoteEdit,
  type ServiceList
} from '../types'
import { viewOf } from '../view'
import { applyWish, undoWish, type QueueState, type ReaderChange, type WishResult } from '../wishes'

export const url = (n: number | string): string => `https://${n}.example/feed`

export const feedIn = (n: number, ...folders: FolderRef[]): ListedFeed => ({
  remoteId: String(n),
  title: `Feed ${n}`,
  url: url(n),
  siteUrl: '',
  folders
})

/** Folders as Miniflux has them, with ids, or as the others do, known by their names. */
export const listOf = (folders: Record<string, string>, ...feeds: ListedFeed[]): ServiceList => ({
  feeds,
  folders: Object.entries(folders).map(([remote, name]) => ({ ref: listedFolder(remote), name }))
})

export class Account {
  state: QueueState
  private made = 0

  constructor(service: SyncService, list: ServiceList | null) {
    this.state = { rules: MANAGE_RULES[service], list, edits: [] }
  }

  get edits(): readonly Edit[] {
    return this.state.edits
  }

  /** What Raven shows: each feed's title and its folders' names. */
  get shown(): Record<string, string> {
    const view = viewOf(this.state.rules, this.state.list, this.edits)
    const names = new Map(view?.folders.map((f) => [f.ref, f.name]))
    return Object.fromEntries(
      (view?.feeds ?? []).map((f) => [
        f.title,
        f.state === 'hidden' ? 'hidden' : f.folders.map((ref) => names.get(ref)).join(' + ')
      ])
    )
  }

  try(change: ReaderChange): WishResult {
    const result = applyWish(this.state, change, `e${++this.made}`)
    if (result.ok) this.state = { ...this.state, edits: result.edits }
    return result
  }

  /** Makes a change that must work, and gives back a new folder's reference. */
  do(change: ReaderChange): FolderRef {
    const result = this.try(change)
    if (!result.ok) throw new Error(`${change.kind}: ${result.why}`)
    return result.folder ?? listedFolder('')
  }

  undo(id: string): void {
    const result = undoWish(this.state, id)
    if (!result.ok) throw new Error(result.why)
    this.state = { ...this.state, edits: result.edits }
  }

  /** Sends the next change; `meanwhile` is what the reader does before the answer comes. */
  send(answer: EditAnswer = { kind: 'done' }, meanwhile?: () => void): RemoteEdit | null {
    const next = nextEdit(this.state)
    if (!next) return null
    this.state = { ...this.state, edits: markSending(this.state, next.id) }
    meanwhile?.()
    this.state = { ...this.state, edits: settleAnswer(this.state, next.id, answer) }
    return next.edit
  }

  read(list: ServiceList): void {
    this.state = { ...this.state, list, edits: settleList(this.state, list) }
  }
}
