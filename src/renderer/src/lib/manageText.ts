// The words for changes to a sync account's feeds and folders. Everything returns a message to
// translate where it is shown; which service it is comes in as its name, never as a case here.
import { errorMessage, type CodedError } from '@shared/errors'
import { msg, type Message, type MessageKey } from '@shared/i18n/translate'
import type { ManagedEdit, ManageProblem } from '@shared/sync/manage'
import type { AccountSyncStatus } from '@shared/sync/types'

/** The account's name on screen, and its service's. For Local they are never shown. */
export interface AccountNames {
  account: string
  service: string
}

/** Why nothing was saved, as a dialog or a toast says it. */
export function problemMessage(why: ManageProblem, { account, service }: AccountNames): Message {
  switch (why) {
    case 'name-empty':
      return msg('dialogs.folder.emptyName')
    case 'name-taken':
      return msg('dialogs.folder.duplicateName')
    case 'name-taken-until-sent':
      return msg('manage.problem.nameSoon', { account })
    case 'name-comma':
      return msg('manage.problem.nameComma', { service })
    case 'name-too-long':
      return msg('manage.problem.nameTooLong', { service })
    case 'no-list':
      return msg('manage.problem.notListed')
    case 'not-found':
      return msg('manage.problem.notFound')
    case 'last-folder':
      return msg('manage.problem.lastFolder', { service })
    case 'needs-folder':
    case 'needs-answer':
      return msg('manage.problem.needsFolder')
    case 'busy':
      return msg('manage.problem.busy')
    case 'save-failed':
      return msg('manage.problem.saveFailed')
    case 'needs-desktop':
      return msg('manage.problem.needsDesktop')
  }
}

const NAME_PROBLEMS: readonly ManageProblem[] = [
  'name-empty',
  'name-taken',
  'name-taken-until-sent',
  'name-comma',
  'name-too-long'
]
/** A problem with the folder's name, which belongs under its field. */
export const isNameProblem = (why: ManageProblem): boolean => NAME_PROBLEMS.includes(why)

/** Why the service refused a change. A feed's fails with the folder's code when that is gone. */
export function refusalMessage(subject: ManagedEdit['subject'], code: string): Message {
  if (subject === 'feed' && code === 'sync-folder-kept') return msg('manage.folderGone')
  return errorMessage({ code } as CodedError)
}

/** Why changes wait, from what the account's last sync ran into. */
export function causeMessage(status: AccountSyncStatus | undefined, account: string): Message {
  if (status?.phase === 'needs-sign-in') return msg('manage.cause.signIn', { account })
  const code = status?.phase === 'failed' ? status.error?.code : undefined
  const isUnreachable = code === 'network' || code === 'timeout' || code === 'proxy-unreachable'
  return msg(isUnreachable ? 'manage.cause.offline' : 'manage.cause.nextSync', { account })
}

/** What a change that isn't settled yet will do, in the status column and on the clock. */
export function statusKey({ state, subject, change }: ManagedEdit): MessageKey {
  if (state !== 'waiting') return 'manage.status.sent'
  if (subject === 'feed') {
    if (change === 'unsubscribe') return 'manage.status.unsubscribe'
    return change === 'follow' ? 'manage.status.add' : 'manage.status.waiting'
  }
  if (change === 'create') return 'manage.status.create'
  return change === 'rename' ? 'manage.status.rename' : 'manage.status.delete'
}

/** An address as a reader would write it: no scheme, no `www.`, no closing slash. */
export const shortAddress = (url: string): string =>
  url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')

/** What a refused change was to do. `unfiled` is the word for no folder. */
export function changeMessage(edit: ManagedEdit, unfiled: string): Message {
  if (edit.subject === 'folder') {
    const { name, newName = '' } = edit
    if (edit.change === 'create') return msg('manage.refusedChange.createFolder', { name })
    return edit.change === 'delete'
      ? msg('manage.refusedChange.deleteFolder', { name })
      : msg('manage.refusedChange.rename', { name, newName })
  }
  const { title: name, newTitle: newName } = edit
  // Followed by now, but not put where it should be: only the move is left to say.
  const isMoveLeft = edit.feedId !== undefined && edit.folder !== undefined
  if (edit.change === 'follow' && !isMoveLeft)
    return msg('manage.refusedChange.follow', { address: shortAddress(edit.url) })
  if (edit.change === 'unsubscribe') return msg('manage.refusedChange.unsubscribe', { name })
  const folder = edit.folder === undefined ? undefined : (edit.folder?.name ?? unfiled)
  if (newName === undefined) return msg('manage.refusedChange.move', { name, folder: folder ?? '' })
  return folder === undefined
    ? msg('manage.refusedChange.rename', { name, newName })
    : msg('manage.refusedChange.renameAndMove', { name, newName, folder })
}
