// The window's changes to a sync account's feeds and folders, checked and rebuilt from known fields.
// Anything else is a broken call, not a reader's mistake, so it throws, and the message never holds
// what was sent. Whether a name can be used or a feed still exists is for the queue's rules.
import { remoteIdOf } from '../../shared/sync/ids'
import {
  MAX_CHANGES,
  type FolderChoice,
  type ManageAnswer,
  type ManageChange
} from '../../shared/sync/manage'
import { isSafeExternalUrl } from '../../shared/url'

const MAX_FOLDERS = 1000
const MAX_TEXT = 1000
const MAX_URL = 8192

type Fields = Record<string, unknown>

const refuse = (): never => {
  throw new Error('Invalid change')
}

const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : refuse()

const text = (value: unknown, max = MAX_TEXT): string =>
  typeof value === 'string' && value.length <= max ? value : refuse()

function title(value: unknown): string {
  const trimmed = text(value).trim()
  return trimmed === '' ? refuse() : trimmed
}

/** One of Raven's ids, which says itself what it is of and whose. */
function idOf(accountId: string, kind: 'f' | 'd', value: unknown): string {
  const id = text(value, MAX_URL)
  const parts = remoteIdOf(id)
  return parts?.accountId === accountId && parts.kind === kind ? id : refuse()
}

function address(value: unknown): string {
  const url = text(value, MAX_URL)
  return url === url.trim() && isSafeExternalUrl(url) ? url : refuse()
}

function choice(accountId: string, value: unknown): FolderChoice {
  if (value === null) return null
  const { id, name } = fieldsOf(value)
  return id === undefined ? { name: text(name) } : { id: idOf(accountId, 'd', id) }
}

function names(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_FOLDERS) return refuse()
  return value.map((name) => text(name))
}

function change(accountId: string, value: unknown): ManageChange {
  const o = fieldsOf(value)
  const place = {
    ...(o.title !== undefined && { title: title(o.title) }),
    ...(o.folder !== undefined && { folder: choice(accountId, o.folder) })
  }
  switch (o.kind) {
    case 'follow':
      return { kind: 'follow', url: address(o.url), ...place }
    case 'unsubscribe':
      return { kind: 'unsubscribe', feedId: idOf(accountId, 'f', o.feedId) }
    case 'edit-feed':
      if (Object.keys(place).length === 0) return refuse()
      return {
        kind: 'edit-feed',
        feedId: idOf(accountId, 'f', o.feedId),
        ...place,
        ...(o.leaves !== undefined && { leaves: names(o.leaves) })
      }
    case 'new-folder':
      return { kind: 'new-folder', name: text(o.name) }
    case 'rename-folder':
      return {
        kind: 'rename-folder',
        folderId: idOf(accountId, 'd', o.folderId),
        name: text(o.name)
      }
    case 'delete-folder':
      return {
        kind: 'delete-folder',
        folderId: idOf(accountId, 'd', o.folderId),
        ...(o.to !== undefined && { to: choice(accountId, o.to) })
      }
    default:
      return refuse()
  }
}

export function parseChanges(accountId: string, value: unknown): ManageChange[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CHANGES) return refuse()
  return value.map((item) => change(accountId, item))
}

export function parseAnswer(accountId: string, value: unknown): ManageAnswer {
  if (value === undefined) return {}
  const { name, folder, to, leaves } = fieldsOf(value)
  return {
    ...(name !== undefined && { name: text(name) }),
    ...(folder !== undefined && { folder: choice(accountId, folder) }),
    ...(to !== undefined && { to: choice(accountId, to) }),
    ...(leaves !== undefined && { leaves: names(leaves) })
  }
}

export const parseEditId = (value: unknown): string => {
  const id = text(value, 200)
  return id === '' ? refuse() : id
}
