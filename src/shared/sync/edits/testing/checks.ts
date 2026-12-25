// What must hold in every random run (SPEC-sync-manage-feeds, "Random sequences"): while the
// reader works, after every saved list, and once the service answers normally again. Test-only.
import type { ErrorCode } from '../../../errors'
import {
  isNewFolder,
  listedFolder,
  remoteFolderOf,
  type Edit,
  type FolderRef,
  type RemoteEdit,
  type RemoteEditResult
} from '../types'
import type { QueueView, ViewFeed } from '../view'
import type { QueueState, ReaderChange } from '../wishes'
import { DEFAULT_FOLDER, isBroken, storedAddress, type SimulatedService } from './services'

/** A run went wrong. `rule` is the same for every failure of a kind, so a run can be shortened. */
export class BrokenRule extends Error {
  constructor(
    readonly rule: string,
    readonly detail = ''
  ) {
    super(detail ? `${rule}: ${detail}` : rule)
  }
}

/** The queue and what Raven shows of it, at one moment. */
export interface Moment {
  state: QueueState
  view: QueueView
}

/** Codes a service's answer or its list leads to. Any other means Raven gave up after three tries. */
const ANSWER_CODES: readonly ErrorCode[] = [
  'sync-feed-refused',
  'sync-folder-name',
  'sync-folder-exists',
  'sync-folder-kept',
  'sync-folders-changed',
  'sync-not-applied'
]
const TRIES = 3

const isRedirected = (url: string): boolean => storedAddress(url) !== url

const nameIn = (view: QueueView, ref: FolderRef): string =>
  view.folders.find((f) => f.ref === ref)?.name ?? remoteFolderOf(ref) ?? 'a new folder'

/** A feed's folders by the names shown, as one text to compare. */
const placeOf = (view: QueueView, feed: ViewFeed): string =>
  feed.folders
    .map((ref) => nameIn(view, ref))
    .sort()
    .join(' + ')

const folderNames = (view: QueueView): string[] => view.folders.map((f) => f.name).sort()

const isFollowed = (feed: ViewFeed | undefined): feed is ViewFeed =>
  feed !== undefined && feed.state !== 'hidden'

const feedAt = (view: QueueView, url: string): ViewFeed | undefined =>
  view.feeds.find((f) => f.url === url)

function describe(view: QueueView): string {
  const feeds = view.feeds.map((f) => `${f.url} "${f.title}" ${f.state} [${placeOf(view, f)}]`)
  return [...feeds.sort(), `folders ${folderNames(view).join(', ')}`].join('; ')
}

export class Checks {
  private readonly agreedUnsubscribes = new Set<string>()
  private readonly sentSinceList = new Set<string>()
  private readonly followsWanted = new Set<string>()
  private readonly followsRefused = new Set<string>()
  private readonly finishedLate = new Set<string>()
  private readonly checkedRefusals = new Set<string>()
  private readonly failedTries = new Map<string, number>()

  constructor(private readonly service: SimulatedService) {}

  /** The view shows a change the moment it is made. */
  changeShown(change: ReaderChange, { view }: Moment): void {
    const missing = (): never => {
      throw new BrokenRule('a change is shown at once', change.kind)
    }
    const hasFolder = (name: string): boolean => view.folders.some((f) => f.name === name)
    switch (change.kind) {
      case 'follow': {
        this.followsWanted.add(change.url)
        // The list may have it already, under the address it redirects to.
        if (isRedirected(change.url)) return
        const feed = feedAt(view, change.url)
        if (!isFollowed(feed) || !this.isIn(view, feed, change.folder)) missing()
        return
      }
      case 'unsubscribe':
        this.followsWanted.delete(change.url)
        if (isFollowed(feedAt(view, change.url))) missing()
        return
      case 'edit-feed': {
        const feed = feedAt(view, change.url)
        if (!isFollowed(feed) || !this.isIn(view, feed, change.folder)) return missing()
        if (change.title !== undefined && feed.title !== change.title) missing()
        return
      }
      case 'new-folder':
        // Without empty folders, it shows once a feed goes in it.
        if (this.service.id === 'miniflux' && !hasFolder(change.name)) missing()
        return
      case 'rename-folder':
        if (!hasFolder(change.name)) missing()
        return
      case 'delete-folder':
        if (view.folders.some((f) => f.ref === change.ref)) missing()
    }
  }

  private isIn(view: QueueView, feed: ViewFeed, folder: FolderRef | null | undefined): boolean {
    if (folder === undefined) return true
    return placeOf(view, feed) === (folder === null ? '' : nameIn(view, folder))
  }

  /** Marking, answering and restarting change what waits, never what the reader sees. */
  viewKept(when: string, before: Moment, after: Moment): void {
    const [was, is] = [describe(before.view), describe(after.view)]
    if (was !== is) throw new BrokenRule(`the view stays the same ${when}`, `${was} -> ${is}`)
  }

  /** Just before an edit goes out, with the queue's row for it. */
  sending(edit: RemoteEdit, row: Edit): void {
    if (edit.kind !== 'unsubscribe') return
    if (row.subject !== 'feed' || row.wish.kind !== 'gone') {
      throw new BrokenRule('an unsubscribe is only sent while it is the latest wish')
    }
    this.agreedUnsubscribes.add(storedAddress(row.url)).add(row.url)
  }

  /** A subscribe that the service may have done, or did. */
  subscribeSent(url: string): void {
    if (this.sentSinceList.has(url)) {
      throw new BrokenRule('a follow is never sent twice without reading the list between', url)
    }
    this.sentSinceList.add(url)
  }

  subscribeFinishedLate(url: string): void {
    this.finishedLate.add(url)
  }

  answered(id: string, answer: RemoteEditResult['kind'] | 'lost' | 'server-error'): void {
    if (answer !== 'lost' && answer !== 'server-error') return
    this.failedTries.set(id, (this.failedTries.get(id) ?? 0) + 1)
  }

  /** The service itself noted something that must never happen. */
  serviceUnharmed(): void {
    const [violation] = this.service.violations
    if (violation) throw new BrokenRule('the service is never harmed', violation)
    const unwanted = this.service.unsubscribed.find((url) => !this.agreedUnsubscribes.has(url))
    if (unwanted) throw new BrokenRule('no feed is unsubscribed without a wish', unwanted)
  }

  /** Every refusal has a cause on the service. Called once a list is saved, because a list can show
   * that a refused follow was done after all. */
  refusalsTrue({ state }: Moment): void {
    for (const edit of state.edits) {
      if (!edit.refused) this.checkedRefusals.delete(edit.id)
      else if (!this.checkedRefusals.has(edit.id)) {
        this.checkedRefusals.add(edit.id)
        if (edit.subject === 'feed') this.followsRefused.add(edit.url)
        if (!this.isTrueRefusal(edit, edit.refused, state.edits)) {
          const subject = edit.subject === 'feed' ? edit.url : `folder ${edit.ref}`
          throw new BrokenRule(`no false refusal (${edit.refused})`, subject)
        }
      }
    }
  }

  private isTrueRefusal(edit: Edit, code: ErrorCode, edits: readonly Edit[]): boolean {
    if (this.fellWithItsFolder(edit, code, edits)) return true
    if (!ANSWER_CODES.includes(code)) return (this.failedTries.get(edit.id) ?? 0) >= TRIES
    // Raven can't know which listed feed a redirected address became.
    if (edit.subject === 'feed') {
      return isRedirected(edit.url) || (code === 'sync-feed-refused' && isBroken(edit.url))
    }
    if (this.service.id === 'freshrss' && edit.ref === listedFolder(DEFAULT_FOLDER)) return true
    if (code !== 'sync-folder-exists' && code !== 'sync-folder-kept') return false
    return edit.wish.kind === 'name' && this.service.unofferedNames().includes(edit.wish.name)
  }

  /** Refused only because the new folder it needs was (rule 5). */
  private fellWithItsFolder(edit: Edit, code: ErrorCode, edits: readonly Edit[]): boolean {
    const { wish } = edit
    const needs = wish.kind === 'gone' ? ('to' in wish ? wish.to : null) : folderOf(wish)
    if (!needs || !isNewFolder(needs)) return false
    return edits.some((e) => e.subject === 'folder' && e.ref === needs && e.refused === code)
  }

  /**
   * A saved list confirms what Raven showed already. Only a refusal may change the view, and only
   * for the feeds and folders it is about. (Nothing else changes these services.)
   */
  listSaved(before: Moment, after: Moment): void {
    this.sentSinceList.clear()
    this.refusedFollowsStay(before, after)

    const { feeds, folders } = this.touchedByRefusals(before, after)
    const changed = (detail: string): never => {
      throw new BrokenRule('the view never changes by itself', detail)
    }
    const { emptyFolders } = before.state.rules
    const defaults = this.defaultNames([before, after])
    const samePlace = (a: string, b: string): boolean =>
      (defaults.has(a) ? '' : a) === (defaults.has(b) ? '' : b)
    const mayMove = (view: QueueView, feed: ViewFeed): boolean =>
      // Without folder ids, any folder's refusal can bring an old name back.
      emptyFolders ? feed.folders.some((r) => folders.has(nameIn(view, r))) : folders.size > 0

    for (const was of before.view.feeds) {
      if (feeds.has(was.url) || isRedirected(was.url)) continue
      const is = feedAt(after.view, was.url)
      if (was.state === 'hidden') {
        if (isFollowed(is)) changed(`the unsubscribed ${was.url} is back`)
        continue
      }
      if (!isFollowed(is)) return changed(`${was.url} vanished`)
      const [from, to] = [placeOf(before.view, was), placeOf(after.view, is)]
      if (!mayMove(before.view, was) && !mayMove(after.view, is) && !samePlace(from, to)) {
        changed(`${was.url} was in [${from}], now in [${to}]`)
      }
      if (hasTitleWish(before.state.edits, was) && was.title !== is.title) {
        changed(`${was.url} was called ${was.title}, now ${is.title}`)
      }
    }
    for (const { url, state } of after.view.feeds) {
      if (state === 'hidden' || feeds.has(url) || feedAt(before.view, url)) continue
      // A redirect gives a feed another address, and a follow can be done after all (rule 20) or,
      // as an accepted risk, only after its list was read.
      const explained =
        url.startsWith('moved') ||
        this.finishedLate.has(url) ||
        (this.followsWanted.has(url) && this.followsRefused.has(url))
      if (!explained) changed(`${url} appeared`)
    }
    if (!emptyFolders) return
    const [was, is] = [folderNames(before.view), folderNames(after.view)]
    const differs = [...was, ...is].find(
      (n) => was.includes(n) !== is.includes(n) && !folders.has(n)
    )
    if (differs) changed(`folder ${differs} ${was.includes(differs) ? 'vanished' : 'appeared'}`)
  }

  /**
   * On FreshRSS "no folder" is how the default one looks until the service has answered. It can
   * show a new name for a while too, before the service turns out to keep the old one.
   */
  private defaultNames(moments: Moment[]): Set<string> {
    if (this.service.id !== 'freshrss') return new Set()
    const ref = listedFolder(DEFAULT_FOLDER)
    const wished = moments.flatMap(({ state }) =>
      state.edits.flatMap((e) =>
        e.subject === 'folder' && e.ref === ref && e.wish.kind === 'name' ? [e.wish.name] : []
      )
    )
    return new Set([DEFAULT_FOLDER, ...wished])
  }

  private refusedFollowsStay(before: Moment, after: Moment): void {
    for (const edit of before.state.edits) {
      if (!edit.refused || edit.subject !== 'feed' || edit.wish.kind !== 'follow') continue
      const listed = after.state.list?.feeds.some((f) => f.url === storedAddress(edit.url))
      if (!listed && !after.state.edits.some((e) => e.id === edit.id)) {
        throw new BrokenRule('a refused follow stays listed', edit.url)
      }
    }
  }

  private touchedByRefusals(
    before: Moment,
    after: Moment
  ): { feeds: Set<string>; folders: Set<string> } {
    const feeds = new Set<string>()
    const folders = new Set<string>()
    const find = (moment: Moment, id: string): Edit | undefined =>
      moment.state.edits.find((e) => e.id === id)
    const ids = new Set([...before.state.edits, ...after.state.edits].map((e) => e.id))
    for (const id of ids) {
      const [was, is] = [find(before, id), find(after, id)]
      const settledNow = is !== undefined && Boolean(was?.refused) !== Boolean(is.refused)
      if (!settledNow && !(was?.refused && was.sent)) continue
      for (const [edit, moment] of [
        [was, before],
        [is, after]
      ] as const) {
        if (!edit) continue
        if (edit.subject === 'feed') {
          feeds.add(edit.url)
          continue
        }
        const { wish, ref } = edit
        folders.add(nameIn(moment.view, ref))
        const listed = moment.state.list?.folders.find((f) => f.ref === ref)
        if (listed) folders.add(listed.name)
        if (wish.kind === 'name') folders.add(wish.name)
        else if (wish.to) folders.add(nameIn(moment.view, wish.to))
      }
    }
    return { feeds, folders }
  }

  /** The service has answered normally for a while: nothing waits, and both sides agree. */
  settled({ state, view }: Moment): void {
    const waiting = state.edits.find((e) => !e.refused)
    if (waiting) throw new BrokenRule('nothing waits for good', JSON.stringify(waiting))

    const list = this.service.list()
    const differs = (detail: string): never => {
      throw new BrokenRule('Raven matches the service in the end', detail)
    }
    for (const feed of list.feeds) {
      const shown = view.feeds.find((f) => f.remoteId === feed.remoteId)
      if (!isFollowed(shown) || shown.title !== feed.title) return differs(feed.url)
      if ([...shown.folders].sort().join() !== [...feed.folders].sort().join()) differs(feed.url)
    }
    if (view.feeds.length !== list.feeds.length) differs('Raven has more feeds')
    const names = list.folders.map((f) => f.name).sort()
    if (folderNames(view).join() !== names.join()) differs(`folders ${names.join(', ')}`)

    const needless = state.edits.find(
      (e) =>
        e.subject === 'feed' && e.wish.kind === 'follow' && list.feeds.some((f) => f.url === e.url)
    )
    if (needless?.subject === 'feed') {
      throw new BrokenRule('a follow that was done is not refused', needless.url)
    }
    const damage = this.service.hiddenDamage()
    if (damage) throw new BrokenRule('the service is never harmed', damage)
  }
}

const folderOf = (wish: Edit['wish']): FolderRef | null | undefined =>
  'folder' in wish ? wish.folder : undefined

const hasTitleWish = (edits: readonly Edit[], feed: ViewFeed): boolean =>
  edits.some(
    (e) =>
      e.subject === 'feed' &&
      !e.refused &&
      (e.remoteId ? e.remoteId === feed.remoteId : e.url === feed.url) &&
      e.wish.kind !== 'gone' &&
      e.wish.title !== undefined
  )
