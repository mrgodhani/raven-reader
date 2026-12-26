import type {
  FolderChoice,
  ManageAnswer,
  ManageProblem,
  ManageReply,
  ManagedEdit,
  NamedFolder
} from '@shared/sync/manage'
import type { LocalChange, Started } from '@/lib/manage'
import { shortAddress } from '@/lib/manageText'
import { useFolderQuestionStore } from '@/stores/folderQuestion'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useI18n } from './useI18n'
import { useManage } from './useManage'
import { useManageMessages, type ChangeSubject } from './useManageMessages'

/** Whether a change was saved; if not, the reader said no, or this is why. */
export type ChangeOutcome = 'saved' | 'cancelled' | ManageProblem

type Asked = Extract<ManageReply, { kind: 'ask-folders' }>['feeds']

/**
 * Makes a change from start to finish: asks about a feed's other folders when it has to, and says
 * what became of the change once that is known, wherever the reader is by then. The caller hears as
 * soon as it is saved, so a dialog never waits for a service.
 */
export function useChanges(): {
  change(subject: ChangeSubject, changes: LocalChange[]): Promise<ChangeOutcome>
  /** Tries a refused change again. `needs-answer` means the reader has to choose something else. */
  retry(edit: ManagedEdit, answer?: ManageAnswer): Promise<ChangeOutcome>
} {
  const settings = useSettingsStore()
  const library = useLibraryStore()
  const question = useFolderQuestionStore()
  const { make, retry: tryAgain } = useManage()
  const { names, report } = useManageMessages()
  const { t } = useI18n()

  const nameOf = (folder: FolderChoice | NamedFolder | undefined): string => {
    if (!folder) return t('shell.sidebar.unfiled')
    if ('name' in folder) return folder.name
    return library.lib.folders.find((f) => f.id === folder.id)?.name ?? ''
  }

  const agrees = (feeds: Asked, folder: FolderChoice | NamedFolder | undefined): Promise<boolean> =>
    question.ask({
      name: feeds.length === 1 ? library.feedsById.get(feeds[0].feedId)?.title : undefined,
      count: feeds.length,
      folders: [...new Set(feeds.flatMap((f) => f.folders))],
      to: nameOf(folder),
      service: names(settings.state.account).service
    })

  /** Sends it, asking before each time it would take feeds out of folders not agreed to yet. */
  async function send(
    subject: ChangeSubject,
    folder: FolderChoice | NamedFolder | undefined,
    attempt: (leaves: ReadonlyMap<string, string[]>) => Promise<Started>
  ): Promise<ChangeOutcome> {
    const accountId = settings.state.account
    const leaves = new Map<string, string[]>()
    for (;;) {
      const started = await attempt(leaves)
      if (started.kind === 'failed') return started.why
      if (started.kind === 'saved') {
        void started.reply.then((reply) => report(subject, reply, accountId))
        return 'saved'
      }
      const isAgreed = await agrees(started.feeds, folder)
      if (!isAgreed || settings.state.account !== accountId) return 'cancelled'
      for (const { feedId, folders } of started.feeds)
        leaves.set(feedId, [...new Set([...(leaves.get(feedId) ?? []), ...folders])])
    }
  }

  function change(subject: ChangeSubject, changes: LocalChange[]): Promise<ChangeOutcome> {
    const move = changes.find((c) => c.kind === 'edit-feed' && c.folder !== undefined)
    const folder = move?.kind === 'edit-feed' ? move.folder : undefined
    return send(subject, folder, (agreed) =>
      make(
        changes.map((c) => {
          const leaves = c.kind === 'edit-feed' ? agreed.get(c.feedId) : undefined
          return c.kind === 'edit-feed' && leaves ? { ...c, leaves } : c
        })
      )
    )
  }

  function retry(edit: ManagedEdit, answer?: ManageAnswer): Promise<ChangeOutcome> {
    const own = edit.subject === 'feed' ? edit.folder : undefined
    const folder = answer?.folder === undefined ? own : answer.folder
    return send(subjectOf(edit, answer), folder, (agreed) => {
      const leaves = [...agreed.values()].flat()
      return tryAgain(edit.id, leaves.length > 0 ? { ...answer, leaves } : answer)
    })
  }

  return { change, retry }
}

/** What a listed change is about, in the words its messages need. */
function subjectOf(edit: ManagedEdit, answer?: ManageAnswer): ChangeSubject {
  if (edit.subject === 'folder') {
    const name = edit.change === 'delete' ? edit.name : (answer?.name ?? edit.newName ?? edit.name)
    return { kind: edit.change, name }
  }
  const name = edit.title || shortAddress(edit.url)
  return { kind: edit.change, name }
}
