// @vitest-environment node
// What only FreshRSS does when its feeds and folders are changed (SPEC-sync-manage-feeds). The
// shared contract, run in `greader.test.ts`, covers what every service does.
import { afterEach, describe, expect, it } from 'vitest'
import type {
  FolderCheck,
  RemoteEdit,
  RemoteEditResult,
  RemoteFolder
} from '../../../../shared/sync/edits/types'
import { MANAGE_RULES } from '../../../../shared/sync/services'
import { SUBSCRIBE_TIMEOUT_MS } from '../../../../shared/sync/types'
import { errorOf } from '../../providerContract'
import { createMockAccount, type MockAccount } from '../../testing/mockAccount'
import type { EditContext, SyncProvider, SyncRequest } from '../types'
import {
  DEFAULT_FOLDER,
  greaderHarness,
  text,
  type GreaderServerOptions,
  type MockGreader
} from './mockGreader'

const URL = 'https://followed.example.test/feed.xml'
const API = '/reader/api/0'

const disposers: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
})

interface Run {
  account: MockAccount
  mock: MockGreader
  provider: SyncProvider
  edit(change: RemoteEdit): Promise<RemoteEditResult>
  finishCheck(check: FolderCheck): Promise<void>
  foldersOf(remoteId: string): string[] | undefined
  /** What the adapter asked of the transport, sign-in and write tokens left out. */
  asked: SyncRequest[]
  context: EditContext
  /** The requests with their forms, and what was handed over, in order. */
  steps: string[]
}

const labelled = (name: string): string => `user/-/label/${name}`

/** An account with feed 52 in Alpha, feed 7 in Beta and feed 9 in the default folder. */
function start(options: GreaderServerOptions = {}): Run {
  const account = createMockAccount()
  const h = greaderHarness(account, options)
  disposers.push(() => h.dispose?.())
  account.addFeed({ remoteId: 'feed/52', folderNames: ['Alpha'] })
  account.addFeed({ remoteId: 'feed/7', folderNames: ['Beta'] })
  account.addFeed({ remoteId: 'feed/9' })
  const asked: SyncRequest[] = []
  const steps: string[] = []
  const ctx = h.context()
  const context: EditContext = {
    ...ctx,
    http: {
      request: (req) => {
        asked.push(req)
        const form = Object.entries(req.form ?? {}).map(([name, value]) => `${name}=${value}`)
        const path = req.path.replace(`${API}/`, '')
        steps.push([req.method, path, form.join('&')].join(' ').trim())
        return ctx.http.request(req)
      }
    },
    saveCheck: (check) => steps.push(check ? `check ${check.from} > ${check.to}` : 'checked'),
    saveFollowed: (remoteId) => steps.push(`followed ${remoteId}`)
  }
  return {
    account,
    mock: h.mock,
    provider: h.provider,
    asked,
    context,
    steps,
    edit: (change) => h.provider.edit!(context, change),
    finishCheck: (check) => h.provider.finishCheck!(context, check),
    foldersOf: (remoteId) => account.feeds.get(remoteId)?.folderNames
  }
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  const thrown = await promise.then(
    (value) => {
      throw new Error(`expected the call to fail, got ${JSON.stringify(value)}`)
    },
    (error: unknown) => error
  )
  return errorOf(thrown).code
}

const named = (name: string): RemoteFolder => ({ remote: name, name })
const move = (remoteId: string, folder: RemoteFolder | null): RemoteEdit => ({
  kind: 'edit-feed',
  remoteId,
  folder,
  leaves: []
})
const rename = (from: string, name: string): RemoteEdit => ({
  kind: 'rename-folder',
  folder: named(from),
  name
})
const remove = (name: string): RemoteEdit => ({ kind: 'delete-folder', folder: named(name) })

const DONE = { kind: 'done' }
const refused = (code: string): unknown => ({ kind: 'refused', code })
/** The servers before and after 1.31.1, which was the first to refuse a rename it can't make. */
const SERVERS: Array<[string, GreaderServerOptions]> = [
  ['1.31.1', {}],
  ['1.24.3', { isOld: true }],
  ['1.31.1 in German', { defaultFolder: 'Unkategorisiert' }],
  ['1.24.3 in German', { isOld: true, defaultFolder: 'Unkategorisiert' }],
  ['1.31.1 in French on MySQL', { defaultFolder: 'Sans catégorie', isMysql: true }],
  ['1.24.3 in French on MySQL', { defaultFolder: 'Sans catégorie', isMysql: true, isOld: true }]
]

describe('greader: following a feed', () => {
  it('follows, hands over the id, then names it and puts it in its folder', async () => {
    const run = start()
    const result = await run.edit({
      kind: 'subscribe',
      url: URL,
      title: 'Mine',
      folder: named('Beta')
    })
    const { remoteId } = run.account.feedList().at(-1)!
    expect(result).toEqual({ kind: 'done', remoteId })
    expect(run.steps).toEqual([
      'GET tag/list',
      `POST subscription/quickadd quickadd=${URL}`,
      `followed ${remoteId}`,
      `POST subscription/edit ac=edit&s=${remoteId}&a=user/-/label/Beta&t=Mine`
    ])
    expect(run.asked.every((req) => req.method === 'GET' || req.writeToken)).toBe(true)
  })

  it('gives only the follow itself longer to answer', async () => {
    const run = start()
    await run.edit({ kind: 'subscribe', url: URL, folder: named('Beta') })
    expect(run.asked.map((req) => req.timeoutMs)).toEqual([
      undefined,
      SUBSCRIBE_TIMEOUT_MS,
      undefined
    ])
  })

  it('leaves the feed in the server’s default folder when no other is chosen', async () => {
    const run = start()
    expect(await run.edit({ kind: 'subscribe', url: URL, folder: null })).toMatchObject(DONE)
    expect(run.asked).toHaveLength(1)
    expect(run.account.feedList().at(-1)).toMatchObject({ feedUrl: URL, folderNames: [] })
  })

  // Every trouble is an English sentence inside a 200, so the list tells them apart.
  it('takes a feed that is followed already, and puts it in its folder', async () => {
    const run = start()
    const { feedUrl: url } = run.account.feeds.get('feed/52')!
    expect(await run.edit({ kind: 'subscribe', url, folder: named('Beta') })).toEqual({
      kind: 'done',
      remoteId: 'feed/52'
    })
    expect(run.foldersOf('feed/52')).toEqual(['Beta'])
    expect(run.steps).toContain('followed feed/52')
  })

  it('is refused for an error inside a 200, and when it has the feed under another address', async () => {
    const run = start()
    run.account.unreadable.add(URL)
    expect(await run.edit({ kind: 'subscribe', url: URL })).toEqual(refused('sync-feed-refused'))
    const other = 'https://old.example.test/feed.xml'
    run.account.redirects.set(other, run.account.feeds.get('feed/52')!.feedUrl)
    expect(await run.edit({ kind: 'subscribe', url: other })).toEqual(refused('sync-feed-refused'))
    expect(run.account.feedList()).toHaveLength(3)
  })

  it('isn’t settled by a success FreshRSS wouldn’t send', async () => {
    const run = start()
    const bodies = [
      '<html>Sign in</html>',
      '{}',
      '[]',
      '{"numResults":1}',
      '{"numResults":1,"streamId":""}',
      ''
    ]
    for (const body of bodies) {
      run.mock.before = () => text(200, body)
      expect(await codeOf(run.edit({ kind: 'subscribe', url: URL })), body).toBe(
        'sync-bad-response'
      )
    }
  })

  it('isn’t started when the folder’s name can’t be used', async () => {
    const run = start()
    run.mock.labels.add('To read')
    for (const name of [' ', 'News ', 'x'.repeat(192), '&'.repeat(39), 'to READ'])
      expect(await run.edit({ kind: 'subscribe', url: URL, folder: { name } }), name).toEqual(
        refused('sync-folder-name')
      )
    expect(run.asked.map((req) => req.method)).toEqual(['GET'])
  })

  it('knows the addresses FreshRSS adds without looking at them', () => {
    const { uncheckedAddress } = MANAGE_RULES.freshrss
    const isUnchecked = (url: string): boolean => uncheckedAddress!.test(url)
    expect(
      ['https://a.test/feed.json', 'https://a.test/JSON', 'https://a.test/x_json_1'].every(
        isUnchecked
      )
    ).toBe(true)
    expect(['https://a.test/feed.xml', 'https://a.test/jsonfeed'].some(isUnchecked)).toBe(false)
  })
})

describe('greader: unsubscribing', () => {
  it('names the feed by its id', async () => {
    const run = start()
    expect(await run.edit({ kind: 'unsubscribe', remoteId: 'feed/52' })).toEqual(DONE)
    expect(run.steps).toEqual(['POST subscription/edit ac=unsubscribe&s=feed/52'])
  })

  it('is over when FreshRSS doesn’t have the feed, but not for another server’s 400', async () => {
    const run = start()
    const change: RemoteEdit = { kind: 'unsubscribe', remoteId: 'feed/404' }
    expect(await run.edit(change)).toEqual({ kind: 'gone' })
    run.mock.before = () => text(400, '<h1>Bad Request</h1>')
    expect(await codeOf(run.edit(change))).toBe('http')
  })
})

describe('greader: changing a feed', () => {
  it('names and moves it in one request', async () => {
    const run = start()
    await run.edit({ ...move('feed/52', named('Beta')), title: 'A & B' } as RemoteEdit)
    expect(run.steps.slice(1)).toEqual([
      'POST subscription/edit ac=edit&s=feed/52&a=user/-/label/Beta&t=A & B'
    ])
  })

  it('isn’t refused for a title that comes back changed', async () => {
    const run = start()
    const change = { kind: 'edit-feed', remoteId: 'feed/52', title: 'Q&A, daily', leaves: [] }
    expect(await run.edit(change as RemoteEdit)).toEqual(DONE)
    expect(run.steps).toEqual(['POST subscription/edit ac=edit&s=feed/52&t=Q&A, daily'])
  })

  it.each(SERVERS)('moves it to the default folder, whatever it is called: %s', async (_, o) => {
    const run = start(o)
    expect(await run.edit(move('feed/52', null))).toEqual(DONE)
    expect(run.foldersOf('feed/52')).toEqual([])
  })

  it('reads the folders once for many moves', async () => {
    const run = start()
    for (const id of ['feed/52', 'feed/7', 'feed/9'])
      expect(await run.edit(move(id, { name: 'Fresh' }))).toEqual(DONE)
    expect(run.steps.filter((step) => step === 'GET tag/list')).toHaveLength(1)
    expect(run.foldersOf('feed/9')).toEqual(['Fresh'])
  })

  it('still takes a folder that a label is almost called like', async () => {
    const run = start()
    run.mock.labels.add('beta')
    expect(await run.edit(move('feed/52', named('Beta')))).toEqual(DONE)
  })

  it('is over when FreshRSS says no to it', async () => {
    const run = start()
    run.mock.before = (req) => (req.method === 'POST' ? text(400, 'Bad Request!') : undefined)
    expect(await run.edit(move('feed/52', named('Beta')))).toEqual({ kind: 'gone' })
  })

  it('isn’t moved to a new folder that differs from another only in capitals', async () => {
    for (const isMysql of [false, true]) {
      const run = start({ isMysql })
      run.mock.emptyFolders.add('News')
      const change = move('feed/52', { name: 'news' })
      expect(await run.edit(change)).toEqual(refused('sync-folder-name'))
      expect(run.foldersOf('feed/52')).toEqual(['Alpha'])
      expect(await run.edit(move('feed/52', { name: 'News' }))).toEqual(DONE)
    }
  })

  it('never files it under the name of an article label', async () => {
    const run = start()
    run.mock.labels.add('To read')
    expect(await run.edit(move('feed/52', { name: 'To read' }))).toEqual(
      refused('sync-folder-name')
    )
    expect(run.foldersOf('feed/52')).toEqual(['Alpha'])
  })

  it('isn’t settled by a page that isn’t FreshRSS’s', async () => {
    const run = start()
    run.mock.before = (req) => (req.method === 'POST' ? text(200, '<html>') : undefined)
    expect(await codeOf(run.edit(move('feed/52', null)))).toBe('sync-bad-response')
  })
})

describe.each(SERVERS)('greader: folders on %s', (_, options) => {
  const shownDefault = options.defaultFolder ?? DEFAULT_FOLDER

  it('are renamed between two looks at the list, with the check saved first', async () => {
    const run = start(options)
    expect(await run.edit(rename('Alpha', 'A & B'))).toEqual(DONE)
    expect(run.steps).toEqual([
      'GET tag/list',
      'check Alpha > A & B',
      `POST rename-tag s=${labelled('Alpha')}&dest=${labelled('A & B')}`,
      'GET tag/list',
      'checked'
    ])
    expect(run.foldersOf('feed/52')).toEqual(['A & B'])
  })

  it('can’t take the name of another folder or of a label', async () => {
    const run = start(options)
    run.mock.labels.add('To read')
    for (const name of ['Beta', 'beta', shownDefault])
      expect(await run.edit(rename('Alpha', name)), name).toEqual(refused('sync-folder-exists'))
    for (const name of ['To read', 'TO READ', '', 'x'.repeat(192), ' Alpha'])
      expect(await run.edit(rename('Alpha', name)), name).toEqual(refused('sync-folder-name'))
    expect(run.asked.every((req) => req.method === 'GET')).toBe(true)
  })

  it('can’t take the name of a folder Raven doesn’t show, which stays as it is', async () => {
    for (const from of ['Alpha', shownDefault]) {
      const run = start(options)
      run.mock.emptyFolders.add('Left over')
      // Before 1.25.0 the server says nothing of such a folder, so only the look afterwards tells.
      const code = options.isOld ? 'sync-folder-kept' : 'sync-folder-exists'
      expect(await run.edit(rename(from, 'Left over')), from).toEqual(refused(code))
      expect([...run.mock.emptyFolders], from).toEqual(['Left over'])
      expect(run.mock.storedDefault, from).toBe(DEFAULT_FOLDER)
    }
  })

  // MySQL takes the two names for one. Raven can't know, and must not harm what has the other one.
  it('leave one alone whose name differs by an accent', async () => {
    for (const from of ['Alpha', shownDefault]) {
      const run = start(options)
      run.account.setFeedFolders('feed/7', ['Café'])
      const result = await run.edit(rename(from, 'Cafe'))
      if (options.isMysql) expect(result, from).toEqual(refused('sync-folder-kept'))
      expect(run.foldersOf('feed/7'), from).toEqual(['Café'])
      expect(run.mock.storedDefault, from).toBe(DEFAULT_FOLDER)

      const other = start(options)
      other.mock.labels.add('Café')
      await other.edit(rename(from, 'Cafe'))
      expect([...other.mock.labels], from).toEqual(['Café'])
    }
  })

  // Only the default folder's shown name can be a label's too, and an old server takes the label.
  it('are left alone with the label when both have the name', async () => {
    const run = start(options)
    run.mock.labels.add(shownDefault)
    expect(await run.edit(remove(shownDefault))).toEqual(refused('sync-folder-kept'))
    expect(await run.edit(rename(shownDefault, 'Mine'))).toEqual(refused('sync-folder-kept'))
    expect([...run.mock.labels]).toEqual([shownDefault])
    expect(run.asked.every((req) => req.method === 'GET')).toBe(true)
  })

  it('are looked up again for each rename', async () => {
    const run = start(options)
    await run.edit(move('feed/9', named('Beta')))
    run.account.setFeedFolders('feed/9', ['Gamma'])
    expect(await run.edit(rename('Alpha', 'Gamma'))).toEqual(refused('sync-folder-exists'))
  })

  it('may change only the capitals of their name', async () => {
    const run = start(options)
    expect(await run.edit(rename('Alpha', 'ALPHA'))).toEqual(DONE)
    expect(run.foldersOf('feed/52')).toEqual(['ALPHA'])
  })

  it('keep the default one as it was, its hidden name included', async () => {
    const run = start(options)
    for (const name of ['Mine', shownDefault.toUpperCase()]) {
      expect(await run.edit(rename(shownDefault, name)), name).toEqual(refused('sync-folder-kept'))
      expect(run.steps.at(-1)).toBe('checked')
      expect(run.mock.storedDefault).toBe(DEFAULT_FOLDER)
    }
    // A feed put in a folder of that name afterwards isn't misfiled.
    expect(await run.edit(move('feed/52', { name: 'Mine' }))).toEqual(DONE)
    expect(run.foldersOf('feed/52')).toEqual(['Mine'])
  })

  it('are refused when the name was taken between the look and the rename', async () => {
    for (const take of [
      (run: Run) => run.mock.labels.add('Gamma'),
      (run: Run) => run.mock.emptyFolders.add('Gamma')
    ]) {
      const run = start(options)
      run.mock.before = (req) => {
        if (req.path !== `${API}/rename-tag`) return
        run.mock.before = null
        take(run)
      }
      expect(await run.edit(rename('Alpha', 'Gamma'))).toEqual(refused('sync-folder-kept'))
      expect(run.foldersOf('feed/52')).toEqual(['Alpha'])
      expect([...run.mock.labels, ...run.mock.emptyFolders]).toEqual(['Gamma'])
    }
  })

  it('say what another app did to them just before the rename', async () => {
    const cases: Array<[(account: MockAccount) => void, string]> = [
      [(account) => account.renameFolder('Alpha', 'Gamma'), 'done'],
      [(account) => account.removeFolder('Alpha'), 'gone']
    ]
    for (const [change, kind] of cases) {
      const run = start(options)
      run.mock.before = (req) => {
        if (req.path !== `${API}/rename-tag`) return
        run.mock.before = null
        change(run.account)
      }
      expect(await run.edit(rename('Alpha', 'Gamma'))).toEqual({ kind })
      expect(run.steps.at(-1)).toBe('checked')
    }
  })

  it('are deleted after a look at whether the name is a folder’s', async () => {
    const run = start(options)
    run.mock.labels.add('To read')
    expect(await run.edit(remove('To read'))).toEqual({ kind: 'gone' })
    expect([...run.mock.labels]).toEqual(['To read'])
    run.steps.length = 0
    expect(await run.edit(remove('Alpha'))).toEqual(DONE)
    expect(run.steps).toEqual([
      'GET tag/list',
      `POST disable-tag s=${labelled('Alpha')}`,
      'GET tag/list'
    ])
    expect(run.foldersOf('feed/52')).toEqual([])
  })

  it('aren’t deleted when it is the default one', async () => {
    const run = start(options)
    expect(await run.edit(remove(shownDefault))).toEqual(refused('sync-folder-kept'))
    expect(run.account.feedList()).toHaveLength(3)
  })

  describe('a rename that was stopped', () => {
    const check = { from: shownDefault, to: 'Mine' }

    /** Stops the rename after its request went out. */
    async function stopped(from: string, name: string): Promise<Run> {
      const run = start(options)
      run.mock.before = ({ path, method }) =>
        method === 'GET' && path === `${API}/tag/list` && run.steps.some((s) => /^check /.test(s))
          ? text(500, '')
          : undefined
      expect(await codeOf(run.edit(rename(from, name)))).toBe('sync-server')
      expect(run.steps).not.toContain('checked')
      run.mock.before = null
      run.steps.length = 0
      return run
    }

    it('is undone the next time when it was the default folder’s', async () => {
      // An old server in another language doesn't find its default folder by the name it shows.
      const isFound = !(options.isOld && options.defaultFolder)
      const run = await stopped(shownDefault, 'Mine')
      expect(run.mock.storedDefault).toBe(isFound ? 'Mine' : DEFAULT_FOLDER)
      await run.finishCheck(check)
      expect(run.mock.storedDefault).toBe(DEFAULT_FOLDER)
      expect(run.steps.at(-1)).toBe('checked')
      // And once more, when the answer to that was lost.
      await run.finishCheck(check)
      expect(run.mock.storedDefault).toBe(DEFAULT_FOLDER)
    })

    it('is left alone when it was made', async () => {
      const run = await stopped('Alpha', 'Gamma')
      await run.finishCheck({ from: 'Alpha', to: 'Gamma' })
      expect(run.steps).toEqual(['GET tag/list', 'checked'])
      expect(run.foldersOf('feed/52')).toEqual(['Gamma'])
    })

    it('never renames a folder or label that has the new name since', async () => {
      for (const to of ['Mine', 'mine']) {
        const run = start(options)
        run.account.setFeedFolders('feed/52', [to])
        await run.finishCheck(check)
        run.account.setFeedFolders('feed/52', [])
        run.mock.emptyFolders.clear()
        run.mock.labels.add(to)
        await run.finishCheck(check)
        expect(run.steps.filter((step) => step.startsWith('POST'))).toEqual([])
      }
    })

    it('stays to be looked at when the look fails', async () => {
      const run = start(options)
      for (const answer of [text(500, ''), text(200, '<html>')]) {
        run.mock.before = () => answer
        await codeOf(run.finishCheck(check))
      }
      expect(run.steps).not.toContain('checked')
    })
  })
})

// Servers before 1.31.0 let another folder have the name the default one is shown under.
it('greader: undoes a rename of the default folder when a second one has its name', async () => {
  const run = start({ defaultFolder: 'Sans catégorie' })
  run.account.setFeedFolders('feed/52', ['Sans catégorie'])
  expect(await run.edit(rename('Sans catégorie', 'Blog'))).toEqual(refused('sync-folder-kept'))
  expect(run.mock.storedDefault).toBe(DEFAULT_FOLDER)
  expect(run.foldersOf('feed/52')).toEqual(['Sans catégorie'])
})

describe('greader: starting an unfinished listing again', () => {
  // The next page starts at an article's id, and an old server skips one if that article is gone.
  it('starts at its first page, from the same moment, and leaves a finished one alone', async () => {
    const { provider, account, context } = start({ isOld: true })
    account.addEntries('feed/52', 30)
    account.addEntries('feed/7', 30)
    const read = async (from: string | null, pages = Infinity): Promise<[string[], string]> => {
      const ids: string[] = []
      let cursor = from ?? ''
      for await (const page of provider.entries(context, from, new Date(0))) {
        ids.push(...page.entries.map((e) => e.remoteId))
        cursor = page.cursor
        if (--pages === 0) break
      }
      return [ids, cursor]
    }
    const [, unfinished] = await read(null, 1)
    account.removeFeed('feed/52')
    const restarted = provider.restartCursor!(unfinished)
    const [ids, finished] = await read(restarted)
    expect(ids).toEqual(account.entryList().map((e) => e.remoteId))
    expect(provider.restartCursor!(finished)).toBe(finished)
  })

  it('hands back a cursor it can’t read', () => {
    const { provider } = start()
    expect(provider.restartCursor!('nonsense')).toBe('nonsense')
  })
})

describe('greader: the folder list', () => {
  it('isn’t used when it doesn’t say what is a folder and what a label', async () => {
    const run = start()
    const bodies = [
      {},
      { tags: [{}] },
      { tags: [{ id: labelled('Alpha') }] },
      { tags: [{ id: labelled('Alpha'), type: 'other' }] }
    ]
    for (const body of bodies) {
      run.mock.before = () =>
        text(200, JSON.stringify(body), { 'content-type': 'application/json' })
      expect(await codeOf(run.edit(remove('Alpha'))), JSON.stringify(body)).toBe(
        'sync-bad-response'
      )
    }
  })
})
