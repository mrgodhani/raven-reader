import { onScopeDispose, reactive, ref, type Ref } from 'vue'
import { toast } from 'vue-sonner'
import { localFolderId } from '@shared/sync/ids'
import type { FolderChoice, ManageReply, ManageResult } from '@shared/sync/manage'
import type { ManageRules } from '@shared/sync/services'
import type { DiscoveredFeed } from '@/lib/discovery'
import { refusalMessage } from '@/lib/manageText'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useI18n } from './useI18n'
import { useManage } from './useManage'
import { useManageMessages, type ChangeSubject } from './useManageMessages'

/** After this long Add feed says that it can be closed. */
const SLOW_MS = 8000

type Wanted = Pick<DiscoveredFeed, 'url' | 'title'>

/** What was asked for, and of which account: another one can be open by the time it answers. */
interface Request {
  feeds: readonly Wanted[]
  folder: FolderChoice | undefined
  accountId: string
  rules: ManageRules
}

interface Misplaced {
  feedId: string
  folder: string
}

/**
 * Follows feeds on the open sync account for Add feed, which stays open until the service has
 * answered. If the reader closes it first (`leave`), the work goes on and the result is a message.
 */
export function useFollow(): {
  isAdding: Ref<boolean>
  isSlow: Ref<boolean>
  /** Why the service refused each feed, by its address. */
  refusals: ReadonlyMap<string, string>
  /** Why nothing was sent. */
  problem: Ref<string>
  /** Resolves to true once the dialog has nothing left to show. */
  follow(feeds: readonly Wanted[], folder: FolderChoice | undefined): Promise<boolean>
  leave(): void
} {
  const settings = useSettingsStore()
  const library = useLibraryStore()
  const sync = useSyncStore()
  const ui = useUiStore()
  const { t } = useI18n()
  const { rules } = useManage()
  const messages = useManageMessages()

  const isAdding = ref(false)
  const isSlow = ref(false)
  const refusals = reactive(new Map<string, string>())
  const problem = ref('')
  let run = 0
  let slowTimer: ReturnType<typeof setTimeout> | undefined

  function leave(): void {
    run++
    clearTimeout(slowTimer)
    isAdding.value = false
    isSlow.value = false
    refusals.clear()
    problem.value = ''
  }
  onScopeDispose(leave)

  /** The change of a feed that was followed, though it couldn't be put in the chosen folder. */
  function misplacedEdit(result: ManageResult, accountId: string): Misplaced | null {
    if (result.state !== 'refused') return null
    const edit = sync.editsOf(accountId).find((e) => e.id === result.id)
    if (edit?.subject !== 'feed' || edit.feedId === undefined || !edit.folder) return null
    return { feedId: edit.feedId, folder: edit.folder.name }
  }

  function misplacedNote({ feedId, folder }: Misplaced, { accountId, rules }: Request): string {
    const folderId = library.feedsById.get(feedId)?.folderId
    const none = rules.unfiled ? 'shell.sidebar.unfiled' : 'dialogs.addFeed.defaultFolder'
    return t('dialogs.addFeed.misplaced', {
      actual: library.lib.folders.find((f) => f.id === folderId)?.name ?? t(none),
      account: messages.names(accountId).account,
      folder
    })
  }

  const uncheckedNote = ({ feeds, accountId, rules }: Request): string | null =>
    feeds.some((f) => rules.uncheckedAddress?.test(f.url))
      ? t('dialogs.addFeed.unchecked', { service: messages.names(accountId).service })
      : null

  const subjectOf = (feeds: readonly Wanted[]): ChangeSubject => ({
    kind: 'follow',
    name: feeds.length === 1 ? feeds[0].title : undefined
  })

  /** Opens the one feed that was followed, or else the folder they went to. */
  function openFollowed(
    feedIds: readonly (string | undefined)[],
    folder: FolderChoice | undefined,
    accountId: string
  ): void {
    ui.view = 'reader'
    const [id] = feedIds
    if (feedIds.length === 1 && id !== undefined && library.feedsById.has(id)) {
      ui.selectSource({ kind: 'feed', id })
      return
    }
    const folderId =
      folder && ('id' in folder ? folder.id : localFolderId(accountId, folder.name.trim()))
    const isThere = library.folders.some((f) => f.id === folderId)
    ui.selectSource(folderId && isThere ? { kind: 'folder', id: folderId } : { kind: 'all' })
  }

  /** What to say once everything asked for was followed. */
  function sayFollowed(feeds: readonly Wanted[], note: string | null): void {
    const name =
      feeds.length === 1 ? feeds[0].title : t('dialogs.addFeed.feedCount', { count: feeds.length })
    toast.success(t('dialogs.addFeed.following', { name }), note ? { description: note } : {})
  }

  async function settle(
    reply: Extract<ManageReply, { kind: 'made' }>,
    request: Request,
    isOpen: boolean
  ): Promise<boolean> {
    const { feeds, folder, accountId } = request
    const misplaced = reply.results.map((r) => misplacedEdit(r, accountId))
    const isFollowed = reply.results.every((r, i) => r.state === 'done' || misplaced[i] !== null)
    if (isFollowed) {
      const elsewhere = misplaced.find((m) => m !== null)
      const note = elsewhere ? misplacedNote(elsewhere, request) : uncheckedNote(request)
      const feedIds = reply.results.map((r, i) =>
        r.state === 'done' ? r.feedId : misplaced[i]?.feedId
      )
      if (isOpen) openFollowed(feedIds, folder, accountId)
      sayFollowed(feeds, note ?? (isOpen ? null : messages.names(accountId).account))
      return true
    }
    if (!isOpen) {
      messages.report(subjectOf(feeds), reply, accountId)
      return true
    }
    let isRefused = false
    const unsettled: { feed: Wanted; result: ManageResult }[] = []
    for (const [i, result] of reply.results.entries()) {
      if (result.state === 'waiting' || result.state === 'not-confirmed')
        unsettled.push({ feed: feeds[i], result })
      if (result.state !== 'refused' || misplaced[i] !== null) continue
      isRefused = true
      refusals.set(feeds[i].url, t(refusalMessage('feed', result.code)))
      // Told here, so it has no place in the list of refused changes.
      await sync.discardEdit(accountId, result.id)
    }
    if (!isRefused) messages.report(subjectOf(feeds), reply, accountId)
    else if (unsettled.length > 0) {
      const results = unsettled.map((u) => u.result)
      messages.report(subjectOf(unsettled.map((u) => u.feed)), { kind: 'made', results }, accountId)
    }
    return !isRefused
  }

  async function follow(
    feeds: readonly Wanted[],
    folder: FolderChoice | undefined
  ): Promise<boolean> {
    if (isAdding.value) return false
    leave()
    const mine = run
    const accountId = settings.state.account
    const request: Request = { feeds, folder, accountId, rules: rules.value }
    isAdding.value = true
    slowTimer = setTimeout(() => (isSlow.value = true), SLOW_MS)
    // The service names the feed itself, so its title there is the one every app shows.
    const started = await sync.edit(
      accountId,
      feeds.map(({ url }) => ({ kind: 'follow', url, ...(folder !== undefined && { folder }) }))
    )
    const reply: ManageReply = started.kind === 'saved' ? await started.reply : started
    const isOpen = mine === run
    if (!messages.isThere(accountId)) {
      if (isOpen) leave()
      return isOpen
    }
    if (reply.kind !== 'made') {
      const why = messages.problem(reply.kind === 'failed' ? reply.why : 'needs-folder', accountId)
      if (isOpen) {
        leave()
        problem.value = why
      } else toast.error(why)
      return !isOpen
    }
    const isFinished = await settle(reply, request, isOpen)
    if (mine === run) {
      clearTimeout(slowTimer)
      isAdding.value = false
      isSlow.value = false
    }
    return isFinished && isOpen
  }

  return { isAdding, isSlow, refusals, problem, follow, leave }
}
