import { describe, expect, it } from 'vitest'
import en from '@shared/i18n/catalogs/en.json'
import { createTranslator } from '@shared/i18n/translate'
import type { ManagedEdit, ManageProblem } from '@shared/sync/manage'
import type { AccountSyncStatus } from '@shared/sync/types'
import {
  causeMessage,
  changeMessage,
  isNameProblem,
  problemMessage,
  shortAddress,
  statusKey
} from './manageText'

const t = createTranslator({ locale: 'en', catalog: en, fallback: en })
const names = { account: 'Work', service: 'Feedbin' }
const status = (over: Partial<AccountSyncStatus>): AccountSyncStatus => ({
  accountId: 'a',
  phase: 'synced',
  lastSyncAt: null,
  error: null,
  pending: 0,
  waitingEdits: 1,
  refusedEdits: 0,
  canManage: true,
  ...over
})
const base = { id: 'e1', state: 'waiting', canUndo: true, undoAffects: 0 } as const
const feed = (over: object): ManagedEdit =>
  ({
    ...base,
    subject: 'feed',
    change: 'edit',
    url: 'https://www.verge.com/feed/',
    title: 'The Verge',
    ...over
  }) as ManagedEdit
const folder = (over: object): ManagedEdit =>
  ({ ...base, subject: 'folder', change: 'rename', name: 'Tech', ...over }) as ManagedEdit

describe('problemMessage', () => {
  it('names the service whose rule it is, and the account a name waits for', () => {
    const said = (why: ManageProblem): string => t(problemMessage(why, names))
    expect(said('name-comma')).toBe('Folder names on Feedbin can’t contain commas.')
    expect(said('name-taken-until-sent')).toContain('Work still uses that name')
    expect(said('last-folder')).toContain('Feedbin')
    expect(said('needs-answer')).toBe(said('needs-folder'))
  })

  it('knows which problems belong under a name field', () => {
    expect((['name-empty', 'name-taken', 'name-too-long'] as const).every(isNameProblem)).toBe(true)
    expect((['save-failed', 'needs-folder', 'busy'] as const).some(isNameProblem)).toBe(false)
  })
})

describe('causeMessage', () => {
  const cause = (over: Partial<AccountSyncStatus> | undefined): string =>
    causeMessage(over && status(over), 'Work').key

  it('says it is offline only when the last sync could not reach the service', () => {
    expect(cause({ phase: 'failed', error: { code: 'network' } })).toBe('manage.cause.offline')
    expect(cause({ phase: 'failed', error: { code: 'timeout' } })).toBe('manage.cause.offline')
    expect(cause({ phase: 'failed', error: { code: 'http', status: 503 } })).toBe(
      'manage.cause.nextSync'
    )
    // An error left over from an earlier run says nothing about this one.
    expect(cause({ phase: 'syncing', error: { code: 'network' } })).toBe('manage.cause.nextSync')
    expect(cause(undefined)).toBe('manage.cause.nextSync')
  })

  it('asks for the sign-in first', () => {
    expect(cause({ phase: 'needs-sign-in', error: { code: 'sync-auth' } })).toBe(
      'manage.cause.signIn'
    )
  })
})

describe('statusKey', () => {
  it('says what will happen to the feed or folder', () => {
    expect(
      [
        feed({}),
        feed({ change: 'unsubscribe' }),
        feed({ change: 'follow' }),
        folder({ change: 'create' }),
        folder({}),
        folder({ change: 'delete' })
      ].map(statusKey)
    ).toEqual([
      'manage.status.waiting',
      'manage.status.unsubscribe',
      'manage.status.add',
      'manage.status.create',
      'manage.status.rename',
      'manage.status.delete'
    ])
  })

  it('says a sent change is sent, whatever it was', () => {
    for (const state of ['sending', 'not-confirmed'])
      expect(statusKey(feed({ change: 'unsubscribe', state }))).toBe('manage.status.sent')
  })
})

describe('changeMessage', () => {
  const said = (edit: ManagedEdit): string => t(changeMessage(edit, 'Unfiled'))

  it('says what each refused change was to do', () => {
    expect(said(feed({ change: 'follow' }))).toBe('Follow verge.com/feed')
    expect(said(feed({ change: 'unsubscribe' }))).toBe('Unsubscribe from The Verge')
    expect(said(feed({ newTitle: 'Verge' }))).toBe('Rename The Verge to Verge')
    expect(said(feed({ folder: { name: 'News' } }))).toBe('Move The Verge to News')
    expect(said(feed({ folder: null }))).toBe('Move The Verge to Unfiled')
    expect(said(feed({ newTitle: 'Verge', folder: { name: 'News' } }))).toBe(
      'Rename The Verge to Verge and move it to News'
    )
    expect(said(folder({ newName: 'Gadgets' }))).toBe('Rename Tech to Gadgets')
    expect(said(folder({ change: 'create' }))).toBe('Create the folder Tech')
    expect(said(folder({ change: 'delete' }))).toBe('Delete the folder Tech')
  })
})

it('shortens an address without losing its path', () => {
  expect(shortAddress('https://example.com/a/feed.xml')).toBe('example.com/a/feed.xml')
  expect(shortAddress('http://www.example.com/')).toBe('example.com')
})
