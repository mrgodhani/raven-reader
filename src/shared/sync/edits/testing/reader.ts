// A reader who changes things at random while syncs fail at random: a seed gives a sequence of
// steps, `runSequence` plays it on a simulated service, and `shorten` finds the smallest one that
// still goes wrong. Test-only (SPEC-sync-manage-feeds, "Random sequences").
import { MANAGE_RULES } from '../../services'
import type { EditAnswer, NextEdit } from '../settle'
import { parseEdit, type Edit, type FolderRef, type ServiceList } from '../types'
import type { QueueView } from '../view'
import type { QueueState, ReaderChange, RetryAnswer, WishResult } from '../wishes'
import { BrokenRule, Checks, type Moment } from './checks'
import {
  LostAnswer,
  startService,
  storedAddress,
  Unavailable,
  type Request,
  type Send,
  type ServiceSetup
} from './services'

/** The rules under test. A test can swap one for a broken one to show that a run catches it. */
export interface QueueUnderTest {
  viewOf(
    rules: QueueState['rules'],
    list: ServiceList | null,
    edits: readonly Edit[]
  ): QueueView | null
  namesInUse(
    rules: QueueState['rules'],
    list: ServiceList,
    edits: readonly Edit[]
  ): { shown: Set<string>; listed: Set<string> }
  applyWish(state: QueueState, change: ReaderChange, id: string): WishResult
  canUndo(edit: Edit): boolean
  undoWish(state: QueueState, id: string): WishResult
  retryWish(state: QueueState, id: string, answer?: RetryAnswer): WishResult
  discardWish(state: QueueState, id: string): WishResult
  resumeEdits(edits: readonly Edit[]): Edit[]
  nextEdit(state: QueueState): NextEdit | null
  markSending(state: QueueState, id: string): Edit[]
  settleAnswer(state: QueueState, id: string, answer: EditAnswer): Edit[]
  settleList(state: QueueState, list: ServiceList): Edit[]
}

const ACTIONS = [
  'follow',
  'follow',
  'unsubscribe',
  'unsubscribe',
  'move',
  'move',
  'move',
  'move and rename',
  'rename feed',
  'rename folder',
  'rename folder',
  'delete folder',
  'delete folder',
  'new folder',
  'undo',
  'undo',
  'retry',
  'discard'
] as const

/** What the reader does. The numbers pick from whatever there is when it happens. */
export interface Action {
  do: (typeof ACTIONS)[number]
  a: number
  b: number
  c: number
}

const FAULTS = [
  'lost, applied',
  'lost, applied',
  'lost, not applied',
  'finished late',
  'rate-limit',
  'offline',
  'server-error',
  'server-error, applied',
  'stopped before',
  'stopped after'
] as const
type Fault = (typeof FAULTS)[number]

export interface Sync {
  do: 'sync'
  /** What goes wrong, by the number of the request it happens to. */
  faults: Array<{ at: number; fault: Fault }>
  /** What the reader does meanwhile, just before or after a request. */
  meanwhile: Array<{ at: number; when: 'before' | 'after'; action: Action }>
}

export type Step = Action | Sync

const FOLDER_NAMES = ['X', 'Y', 'Z', 'Empty', 'Silent', 'A', 'B', 'C', '+1', '=A']
/** `moved` redirects, `broken` can't be read, `failing` and `silent` never get an answer. */
const ADDRESSES = [
  'new-0',
  'feed-0',
  'new-1',
  'feed-1',
  'feed-2',
  'moved-0',
  'broken-0',
  'feed-3',
  'failing-0',
  'silent-0'
]

/** mulberry32: small, and the same numbers for the same seed everywhere. */
function numbersFrom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function sequenceFrom(seed: number): Step[] {
  const random = numbersFrom(Math.imul(seed, 7919) + 13)
  const below = (n: number): number => Math.floor(random() * n)
  const action = (): Action => ({
    do: ACTIONS[below(ACTIONS.length)],
    a: below(10),
    b: below(56),
    c: below(3)
  })
  const sync = (): Sync => {
    const faults: Sync['faults'] = []
    const meanwhile: Sync['meanwhile'] = []
    if (random() < 0.75)
      for (let n = 1 + below(3); n > 0; n--)
        faults.push({ at: below(12), fault: FAULTS[below(FAULTS.length)] })
    if (random() < 0.35)
      for (let n = 1 + below(2); n > 0; n--)
        meanwhile.push({
          at: below(9),
          when: random() < 0.5 ? 'before' : 'after',
          action: action()
        })
    return { do: 'sync', faults, meanwhile }
  }
  return Array.from({ length: 2 + below(11) }, () => (random() < 0.45 ? sync() : action()))
}

/** Raven was quit in the middle of a request. */
class Stopped extends Error {}
/** A change was made while the list was being read, so the sync starts again. */
class StartAgain extends Error {}

const pick = <T>(all: readonly T[], n: number): T | undefined =>
  all.length > 0 ? all[n % all.length] : undefined

export interface RunResult {
  broken: BrokenRule | null
  log: string[]
  /** Reader's actions that did something, and refusals met: a run without any shows little. */
  acted: number
  refused: number
}

class Run {
  readonly log: string[] = []
  acted = 0
  refused = 0
  private state: QueueState
  private readonly service: ReturnType<typeof startService>['service']
  private readonly adapter: ReturnType<typeof startService>['adapter']
  private readonly checks: Checks
  private nextId = 1
  private lateSubscribes: Array<() => void> = []

  constructor(
    private readonly queue: QueueUnderTest,
    setup: ServiceSetup
  ) {
    const { service, adapter } = startService(setup)
    this.service = service
    this.adapter = adapter
    this.checks = new Checks(service)
    this.state = { rules: MANAGE_RULES[setup.service], list: service.list(), edits: [] }
  }

  play(steps: readonly Step[]): void {
    for (const step of steps) {
      if (step.do === 'sync') this.sync(step)
      else this.act(step)
      this.checks.serviceUnharmed()
    }
    this.log.push('the service answers normally from here')
    for (let i = 0; i < 18; i++) this.sync({ do: 'sync', faults: [], meanwhile: [] })
    this.checks.serviceUnharmed()
    this.checks.settled(this.moment())
  }

  private moment(): Moment {
    const { rules, list, edits } = this.state
    const view = this.queue.viewOf(rules, list, edits)
    if (!view) throw new Error('there is always a list here')
    return { state: this.state, view }
  }

  // --- The reader

  private freeName(n: number): string | undefined {
    const { rules, list, edits } = this.state
    if (!list) return undefined
    const { shown, listed } = this.queue.namesInUse(rules, list, edits)
    return pick(
      FOLDER_NAMES.filter((name) => !shown.has(name) && !listed.has(name)),
      n
    )
  }

  /** Applies a change, checks that it shows, and returns whether it was possible. */
  private change(change: ReaderChange): WishResult {
    const result = this.queue.applyWish(this.state, change, `e${this.nextId++}`)
    this.log.push(`${JSON.stringify(change)}${result.ok ? '' : ` -> ${result.why}`}`)
    if (!result.ok) return result
    if (change.kind === 'new-folder' || change.kind === 'rename-folder')
      this.service.allowFolder(change.name)
    this.take(result.edits)
    this.checks.changeShown(change, this.moment())
    this.acted++
    return result
  }

  private take(edits: Edit[]): void {
    // What storage does to a row. A row that doesn't come back the same would be lost there.
    for (const edit of edits) {
      const stored = JSON.stringify(edit)
      if (JSON.stringify(sorted(parseEdit(JSON.parse(stored)))) !== JSON.stringify(sorted(edit)))
        throw new BrokenRule('a row survives being stored', stored)
    }
    const subjects = edits
      .filter((e) => !e.refused)
      .map((e) => (e.subject === 'feed' ? e.url : e.ref))
    if (new Set(subjects).size < subjects.length)
      throw new BrokenRule('one row for a feed or folder', subjects.join(', '))
    this.state = { ...this.state, edits }
  }

  /** Any folder shown, a new one, or none where that is possible. */
  private folderFor(n: number, current?: FolderRef): FolderRef | null | undefined {
    const refs: Array<FolderRef | null | 'new'> = this.moment()
      .view.folders.map((f) => f.ref)
      .filter((ref) => ref !== current)
    refs.push('new')
    if (this.state.rules.unfiled) refs.push(null)
    const choice = pick(refs, n)
    if (choice !== 'new') return choice
    const name = this.freeName(n >> 3)
    if (name === undefined) return undefined
    const made = this.change({ kind: 'new-folder', name })
    return made.ok ? made.folder : undefined
  }

  private act({ do: kind, a, b, c }: Action): void {
    const { view, state } = this.moment()
    const listed = view.feeds.filter((f) => f.state === 'listed')
    switch (kind) {
      case 'follow': {
        const url = pick(ADDRESSES, a)
        const shown = view.feeds.find((f) => f.url === url)
        const waits = state.edits.some(
          (e) => e.subject === 'feed' && e.url === url && !e.refused && e.wish.kind !== 'gone'
        )
        if (url === undefined || waits || (shown && shown.state !== 'hidden')) return
        const folder = this.canUndoUnsubscribe(url) ? undefined : this.folderFor(b)
        if (folder === undefined && !this.canUndoUnsubscribe(url)) return
        this.change({ kind: 'follow', url, ...(folder !== undefined && { folder }) })
        return
      }
      case 'unsubscribe': {
        const feed = pick([...listed, ...view.feeds.filter((f) => f.state === 'to-add')], a)
        if (feed) this.change({ kind: 'unsubscribe', url: feed.url })
        return
      }
      case 'rename feed': {
        const feed = pick(listed, a)
        if (feed) this.change({ kind: 'edit-feed', url: feed.url, title: `Title ${b}` })
        return
      }
      case 'move':
      case 'move and rename': {
        const feed = pick(listed, a)
        const folder = feed && this.folderFor(b, feed.folders[0])
        if (!feed || folder === undefined) return
        const title = kind === 'move' ? {} : { title: `Title ${c}` }
        this.change({ kind: 'edit-feed', url: feed.url, folder, ...title })
        return
      }
      case 'new folder': {
        const name = this.state.rules.emptyFolders ? this.freeName(a) : undefined
        if (name !== undefined) this.change({ kind: 'new-folder', name })
        return
      }
      case 'rename folder': {
        const folder = pick(view.folders, a)
        const before = state.list?.folders.find((f) => f.ref === folder?.ref)?.name
        const name = b % 4 === 3 && before !== folder?.name && before ? before : this.freeName(b)
        if (folder && name !== undefined)
          this.change({ kind: 'rename-folder', ref: folder.ref, name })
        return
      }
      case 'delete folder': {
        const folder = pick(view.folders, a)
        if (!folder) return
        const others = view.folders.filter((f) => f.ref !== folder.ref)
        const to = state.rules.deletedFolderFeeds === 'ask' ? pick(others, b)?.ref : undefined
        this.change({ kind: 'delete-folder', ref: folder.ref, ...(to && { to }) })
        return
      }
      case 'undo': {
        const edit = pick(state.edits.filter(this.queue.canUndo), a)
        if (edit) this.redo('undo', edit, this.queue.undoWish(state, edit.id))
        return
      }
      case 'discard': {
        const edit = pick(state.edits.filter(canRetry), a)
        if (edit) this.redo('discard', edit, this.queue.discardWish(state, edit.id))
        return
      }
      case 'retry': {
        const edit = pick(state.edits.filter(canRetry), a)
        if (!edit) return
        let result = this.queue.retryWish(state, edit.id)
        if (!result.ok && result.why === 'needs-answer') {
          const folders = view.folders.filter((f) => edit.subject === 'feed' || f.ref !== edit.ref)
          const folder = pick(folders, b)?.ref
          const name = this.freeName(b)
          const answer: RetryAnswer =
            edit.subject === 'feed'
              ? { folder: folder ?? null }
              : edit.wish.kind === 'gone'
                ? { to: folder }
                : { name }
          result = this.queue.retryWish(state, edit.id, answer)
        }
        this.redo('try again', edit, result)
      }
    }
  }

  private canUndoUnsubscribe(url: string): boolean {
    return this.state.edits.some(
      (e) =>
        e.subject === 'feed' && e.url === url && e.wish.kind === 'gone' && this.queue.canUndo(e)
    )
  }

  private redo(what: string, edit: Edit, result: WishResult): void {
    this.log.push(`${what} ${JSON.stringify(edit)}${result.ok ? '' : ` -> ${result.why}`}`)
    if (!result.ok) return
    for (const e of result.edits)
      if (e.subject === 'folder' && !e.refused && e.wish.kind === 'name')
        this.service.allowFolder(e.wish.name)
    this.take(result.edits)
    this.moment()
    this.acted++
  }

  // --- Raven

  private sync(plan: Sync): void {
    this.log.push('sync')
    let requests = 0
    const carry =
      (onChange: () => void): Send =>
      (request, run) => {
        const at = requests++
        if (requests > 400) throw new BrokenRule('a sync comes to an end', 'too many requests')
        this.meanwhile(plan, at, 'before', onChange)
        const answer = this.answer(request, run, this.faultOf(plan, at, request))
        this.meanwhile(plan, at, 'after', onChange)
        return answer
      }
    try {
      for (let round = 0; ; round++) {
        if (round > 14) throw new BrokenRule('a sync comes to an end', 'syncs again without end')
        const sending = this.sendEdits(carry(() => {}))
        if (sending === 'unavailable') return
        try {
          const read = this.readList(
            carry(() => {
              throw new StartAgain()
            })
          )
          if (!read) return
        } catch (error) {
          if (error instanceof StartAgain) continue
          throw error
        }
        if (sending === 'server-error' || !this.queue.nextEdit(this.state)) return
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error
      this.log.push('  Raven is quit')
    }
  }

  private meanwhile(plan: Sync, at: number, when: 'before' | 'after', onChange: () => void): void {
    const actions = plan.meanwhile.filter((m) => m.at === at && m.when === when)
    const acted = this.acted
    for (const { action } of actions) this.act(action)
    if (this.acted > acted) onChange()
  }

  private faultOf(plan: Sync, at: number, { name, about = '' }: Request): Fault | undefined {
    if (name === 'subscribe' && about.startsWith('failing')) return 'server-error'
    if (name === 'subscribe' && about.startsWith('silent')) return 'lost, not applied'
    if (name === 'create folder' && about === 'Silent') return 'lost, not applied'
    return plan.faults.find((f) => f.at === at)?.fault
  }

  private answer<T>(request: Request, run: () => T, fault: Fault | undefined): T {
    const { name, about = '' } = request
    this.log.push(`  ${name}${fault ? ` [${fault}]` : ''}`)
    const isSubscribe = name === 'subscribe'
    const finishesLate = fault === 'finished late' && isSubscribe
    // An answer that says the feed wasn't added settles it: the reader may try again at once.
    const mayBeDone = fault !== undefined && /lost|applied|after|late/.test(fault)
    if (isSubscribe && mayBeDone) this.checks.subscribeSent(about)
    switch (fault) {
      case 'rate-limit':
      case 'offline':
      case 'server-error':
        throw new Unavailable(fault)
      case 'server-error, applied':
        run()
        throw new Unavailable('server-error')
      case 'lost, not applied':
        throw new LostAnswer()
      case 'lost, applied':
        run()
        throw new LostAnswer()
      case 'stopped before':
        throw new Stopped()
      case 'stopped after':
        run()
        throw new Stopped()
    }
    if (finishesLate) {
      this.lateSubscribes.push(() => {
        this.checks.subscribeFinishedLate(about)
        run()
      })
      throw new LostAnswer()
    }
    const answer = run()
    if (isSubscribe && (answer as { remoteId?: string }).remoteId !== undefined)
      this.checks.subscribeSent(about)
    return answer
  }

  private sendEdits(send: Send): 'sent' | 'unavailable' | 'server-error' {
    this.take(this.queue.resumeEdits(this.state.edits))
    try {
      this.adapter.finishCheck(send)
      if (!this.queue.nextEdit(this.state)) return 'sent'
      this.adapter.prepare(send)
    } catch (error) {
      if (error instanceof LostAnswer || error instanceof Unavailable) return 'unavailable'
      throw error
    }
    for (;;) {
      try {
        this.adapter.finishCheck(send)
      } catch (error) {
        if (error instanceof LostAnswer || error instanceof Unavailable) return 'unavailable'
        throw error
      }
      const next = this.queue.nextEdit(this.state)
      if (!next) return 'sent'
      const row = this.state.edits.find((e) => e.id === next.id)
      if (!row) throw new Error('the next edit has a row')
      this.checks.sending(next.edit, row)
      const before = this.moment()
      this.take(this.queue.markSending(this.state, next.id))
      this.checks.viewKept('when a change is sent', before, this.moment())

      const answer = this.send(next, send)
      this.log.push(`    ${JSON.stringify(next.edit)} -> ${JSON.stringify(answer)}`)
      const { kind } = answer
      this.checks.answered(
        next.id,
        kind === 'stopped' ? (answer.cause === 'server-error' ? 'server-error' : 'done') : kind
      )
      const sent = this.moment()
      this.take(this.queue.settleAnswer(this.state, next.id, answer))
      // The id in the answer can show that a redirected address is a feed already listed.
      const foundByRedirect =
        next.edit.kind === 'subscribe' && storedAddress(next.edit.url) !== next.edit.url
      if (kind !== 'refused' && kind !== 'gone' && !foundByRedirect)
        this.checks.viewKept('when a change is answered', sent, this.moment())
      if (kind === 'stopped')
        return answer.cause === 'server-error' ? 'server-error' : 'unavailable'
    }
  }

  private send({ edit }: NextEdit, send: Send): EditAnswer {
    try {
      return this.adapter.edit(edit, send)
    } catch (error) {
      if (error instanceof LostAnswer) return { kind: 'lost' }
      if (!(error instanceof Unavailable)) throw error
      const cause = error.why === 'server-error' ? 'server-error' : 'unavailable'
      return { kind: 'stopped', cause, partly: error.partly }
    }
  }

  private readList(send: Send): boolean {
    let list: ServiceList
    try {
      list = send({ name: 'list' }, () => ({ status: 200, list: this.service.list() })).list
    } catch (error) {
      if (error instanceof LostAnswer || error instanceof Unavailable) return false
      throw error
    }
    const before = this.moment()
    const edits = this.queue.settleList(this.state, list)
    this.state = { ...this.state, list }
    this.take(edits)
    this.log.push(`  saved; waiting: ${JSON.stringify(edits)}`)
    this.checks.listSaved(before, this.moment())
    this.noteRefusals()
    for (const finish of this.lateSubscribes.splice(0)) finish()
    return true
  }

  private noteRefusals(): void {
    this.checks.refusalsTrue(this.moment())
    this.refused += this.state.edits.some((e) => e.refused) ? 1 : 0
  }
}

const canRetry = (edit: Edit): boolean => edit.refused !== undefined && !edit.sent

/** With keys in order and undefined ones left out, so that two rows compare as text. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  const fields = Object.entries(value).filter(([, v]) => v !== undefined)
  return Object.fromEntries(
    fields.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])
  )
}

export function runSequence(
  queue: QueueUnderTest,
  setup: ServiceSetup,
  steps: readonly Step[]
): RunResult {
  const run = new Run(queue, setup)
  let broken: BrokenRule | null = null
  try {
    run.play(steps)
  } catch (error) {
    if (!(error instanceof BrokenRule)) {
      const { message } = error as Error
      throw new Error(`${message}\n${run.log.join('\n')}`, { cause: error })
    }
    broken = error
  }
  return { broken, log: run.log, acted: run.acted, refused: run.refused }
}

/** The shortest sequence found that breaks the same rule. */
export function shorten(
  queue: QueueUnderTest,
  setup: ServiceSetup,
  steps: readonly Step[],
  rule: string
): Step[] {
  const stillBreaks = (tried: readonly Step[]): boolean => {
    try {
      return runSequence(queue, setup, tried).broken?.rule === rule
    } catch {
      return false
    }
  }
  let shortest = [...steps]
  for (;;) {
    const shorter = simplerThan(shortest).find(stillBreaks)
    if (!shorter) return shortest
    shortest = shorter
  }
}

function simplerThan(steps: Step[]): Step[][] {
  const without = <T>(all: T[], i: number): T[] => all.filter((_, j) => j !== i)
  const variants = steps.map((_, i) => without(steps, i))
  steps.forEach((step, i) => {
    const put = (...replacement: Step[]): number =>
      variants.push([...steps.slice(0, i), ...replacement, ...steps.slice(i + 1)])
    if (step.do !== 'sync') {
      for (const key of ['a', 'b', 'c'] as const) if (step[key] > 0) put({ ...step, [key]: 0 })
      return
    }
    step.faults.forEach((_, j) => put({ ...step, faults: without(step.faults, j) }))
    step.meanwhile.forEach(({ action }, j) => {
      const rest = { ...step, meanwhile: without(step.meanwhile, j) }
      put(rest)
      put(action, rest)
    })
  })
  return variants
}

/** The first of `count` seeds that goes wrong, told so that it can be played again. */
export function firstFailure(
  queue: QueueUnderTest,
  setup: ServiceSetup,
  count: number,
  from = 1
): string | null {
  for (let seed = from; seed < from + count; seed++) {
    const steps = sequenceFrom(seed)
    const { broken } = runSequence(queue, setup, steps)
    if (!broken) continue
    const shortest = shorten(queue, setup, steps, broken.rule)
    const { log, broken: again } = runSequence(queue, setup, shortest)
    return [
      `seed ${seed} on ${JSON.stringify(setup)}: ${again?.message}`,
      `shortest: ${JSON.stringify(shortest)}`,
      ...log
    ].join('\n')
  }
  return null
}
