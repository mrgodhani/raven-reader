import { toast } from 'vue-sonner'
import { msg, type Message, type Translate } from '@shared/i18n/translate'
import type { ManageProblem, ManageReply, ManageResult } from '@shared/sync/manage'
import { LOCAL_ACCOUNT, SERVICE_NAMES, accountLabel, listAccounts, localize } from '@/lib/accounts'
import { tally } from '@/lib/manage'
import { causeMessage, problemMessage, refusalMessage, type AccountNames } from '@/lib/manageText'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useI18n } from './useI18n'

/** What the reader asked for, as the messages about it need it. A `name` is for a single feed. */
export type ChangeSubject =
  /** Without a name it is about a selection. */
  | { kind: 'unsubscribe'; name?: string }
  | { kind: 'move'; folder: string }
  | { kind: 'follow'; name?: string }
  | { kind: 'edit' | 'create' | 'rename' | 'delete'; name: string }

const isAboutFolder = ({ kind }: ChangeSubject): boolean =>
  kind === 'create' || kind === 'rename' || kind === 'delete'

function doneMessage(subject: ChangeSubject, count: number, t: Translate): Message {
  switch (subject.kind) {
    case 'unsubscribe':
      return subject.name === undefined
        ? msg('manage.done.unsubscribeMany', { count })
        : msg('manage.done.unsubscribe', { name: subject.name })
    case 'move':
      return msg('settings.feeds.moved', { count, folder: subject.folder })
    case 'edit':
      return msg('dialogs.editFeed.updated')
    case 'follow':
      return msg('dialogs.addFeed.following', {
        name: subject.name ?? t('dialogs.addFeed.feedCount', { count })
      })
    case 'create':
      return msg('dialogs.folder.created', { name: subject.name })
    case 'rename':
      return msg('dialogs.folder.renamed', { name: subject.name })
    case 'delete':
      return msg('shell.sidebar.deleted', { name: subject.name })
  }
}

function waitingMessage(subject: ChangeSubject, count: number): Message {
  switch (subject.kind) {
    case 'unsubscribe':
      return subject.name === undefined
        ? msg('manage.waiting.unsubscribeMany', { count })
        : msg('manage.waiting.unsubscribe', { name: subject.name })
    case 'move':
      return msg('manage.waiting.move', { count, folder: subject.folder })
    case 'follow':
      return subject.name === undefined
        ? msg('manage.waiting.followMany', { count })
        : msg('manage.waiting.follow', { name: subject.name })
    case 'edit':
      return msg('manage.waiting.edit', { name: subject.name })
    case 'create':
      return msg('manage.waiting.create', { name: subject.name })
    case 'rename':
      return msg('manage.waiting.rename', { name: subject.name })
    case 'delete':
      return msg('manage.waiting.delete', { name: subject.name })
  }
}

/** Says, once, what became of a change, whenever that turns out and wherever the reader is by then. */
export function useManageMessages(): {
  names(accountId: string): AccountNames
  /** Whether the account is still in Raven. Nothing is said about one that was removed. */
  isThere(accountId: string): boolean
  problem(why: ManageProblem, accountId?: string): string
  report(subject: ChangeSubject, reply: ManageReply, accountId: string): void
  undo(accountId: string, id: string): Promise<boolean>
} {
  const settings = useSettingsStore()
  const sync = useSyncStore()
  const ui = useUiStore()
  const { t } = useI18n()

  function names(accountId: string): AccountNames {
    const entry = listAccounts(settings.state.accounts).find((a) => a.id === accountId)
    if (entry?.kind !== 'sync') return { account: '', service: '' }
    return {
      account: localize(t, accountLabel(entry)),
      service: SERVICE_NAMES[entry.account.service]
    }
  }

  const isThere = (accountId: string): boolean =>
    accountId === LOCAL_ACCOUNT || settings.state.accounts.some((a) => a.id === accountId)

  /** The same words for every account, except where Local has always had its own. */
  function sayDone(subject: ChangeSubject, count: number, accountId: string): void {
    const isLocal = accountId === LOCAL_ACCOUNT
    if (isLocal && subject.kind === 'unsubscribe') toast(t('settings.feeds.deleted', { count }))
    else if (isLocal && subject.kind === 'delete')
      toast(t(doneMessage(subject, count, t)), {
        description: t('shell.sidebar.deletedDescription')
      })
    else if (['unsubscribe', 'delete', 'move'].includes(subject.kind))
      toast(t(doneMessage(subject, count, t)))
    else toast.success(t(doneMessage(subject, count, t)))
  }

  const problem = (why: ManageProblem, accountId = settings.state.account): string =>
    t(problemMessage(why, names(accountId)))

  async function undo(accountId: string, id: string): Promise<boolean> {
    const reply = await sync.undoEdit(accountId, id)
    if (!reply.ok) toast.error(problem(reply.why, accountId))
    return reply.ok
  }

  const show = (accountId: string): { label: string; onClick: () => void } => ({
    label: t('manage.show'),
    onClick: () => ui.showChanges(accountId)
  })

  function reportOne(subject: ChangeSubject, result: ManageResult, accountId: string): void {
    const { account } = names(accountId)
    switch (result.state) {
      case 'done':
        sayDone(subject, 1, accountId)
        return
      case 'waiting': {
        const status = sync.statusOf(accountId)
        const action =
          status?.phase === 'needs-sign-in'
            ? { label: t('shell.sidebar.syncSettings'), onClick: () => ui.openSettings('sync') }
            : { label: t('shell.sidebar.undo'), onClick: () => void undo(accountId, result.id) }
        toast(t(waitingMessage(subject, 1)), {
          description: t(causeMessage(status, account)),
          action
        })
        return
      }
      case 'not-confirmed':
        toast(t('manage.notConfirmed', { account }), {
          description: t('manage.notConfirmedHint'),
          action: show(accountId)
        })
        return
      case 'refused':
        toast.error(t('manage.refused', { account }), {
          description: t(refusalMessage(isAboutFolder(subject) ? 'folder' : 'feed', result.code)),
          action: show(accountId)
        })
        return
      case 'gone':
        toast(t('manage.gone', { account }))
        return
      case 'undone':
    }
  }

  function reportMany(
    subject: ChangeSubject,
    results: readonly ManageResult[],
    accountId: string
  ): void {
    const { done, waiting, notConfirmed, failed } = tally(results)
    if (done + waiting + notConfirmed + failed === 0) return // all taken back
    if (waiting + notConfirmed + failed === 0) {
      sayDone(subject, done, accountId)
      return
    }
    const { account } = names(accountId)
    const action = show(accountId)
    const isAllWaiting = done + notConfirmed + failed === 0
    if (isAllWaiting) {
      const description = t(causeMessage(sync.statusOf(accountId), account))
      toast(t(waitingMessage(subject, waiting)), { description, action })
      return
    }
    // What went best is the title; the rest is counted under it.
    const rest = [
      done > 0 && waiting > 0 && t('manage.part.waiting', { count: waiting }),
      notConfirmed > 0 && t('manage.part.notConfirmed', { count: notConfirmed }),
      failed > 0 && t('manage.part.failed', { count: failed })
    ]
    const description = rest.filter((part) => part !== false).join(' · ')
    if (done > 0) toast(t(doneMessage(subject, done, t)), { description, action })
    else if (waiting > 0) toast(t(waitingMessage(subject, waiting)), { description, action })
    else if (failed > 0) toast.error(t('manage.refused', { account }), { description, action })
    else toast(t('manage.notConfirmed', { account }), { description, action })
  }

  return {
    names,
    isThere,
    problem,
    undo,
    report(subject, reply, accountId) {
      if (!isThere(accountId)) return
      if (reply.kind !== 'made') {
        // Planned and refused after all, which only a change made meanwhile can cause.
        toast.error(problem(reply.kind === 'failed' ? reply.why : 'save-failed', accountId))
      } else if (reply.results.length === 1) {
        reportOne(subject, reply.results[0], accountId)
      } else {
        reportMany(subject, reply.results, accountId)
      }
    }
  }
}
