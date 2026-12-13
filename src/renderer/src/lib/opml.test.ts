import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibraryState } from '@shared/types'
import { initI18n, resetI18nForTests, useI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { applyImport, parseOpml, planImport, serializeOpml } from './opml'

// Shaped like a Feedly export: nested folders, mixed attribute spellings, an invalid entry.
const FEEDLY = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="1.0">
  <head><title>Feedly subscriptions</title></head>
  <body>
    <outline text="Design" title="Design">
      <outline type="rss" text="Grid Theory" title="Grid Theory" xmlUrl="https://gridtheory.example/rss" htmlUrl="https://gridtheory.example/"/>
      <outline type="rss" text="Type Notes" xmlurl="https://typenotes.example/feed"/>
      <outline text="Studios">
        <outline type="rss" text="Small Studio" xmlUrl="https://smallstudio.example/feed.xml"/>
      </outline>
    </outline>
    <outline text="Science">
      <outline type="rss" text="Field Station" xmlUrl="https://fieldstation.example/atom.xml"/>
      <outline type="rss" text="Broken" xmlUrl="javascript:alert(1)"/>
      <outline type="rss" text="No address"/>
    </outline>
    <outline type="rss" text="Loose Feed" xmlUrl="loose.example/rss"/>
    <outline type="rss" text="Grid Theory again" xmlUrl="https://gridtheory.example/rss"/>
  </body>
</opml>`

function library(): LibraryState {
  return {
    version: 1,
    folders: [{ id: 'f-design', name: 'design' }],
    feeds: [
      {
        id: 'g',
        title: 'Grid Theory',
        url: 'https://gridtheory.example/rss',
        siteUrl: 'https://gridtheory.example',
        folderId: 'f-design',
        color: '#2F5D8A',
        kind: 'article',
        status: 'ok'
      },
      {
        id: 'u',
        title: 'Loose & <Odd> "Notes"',
        url: 'https://loose-notes.example/feed?a=1&b=2',
        siteUrl: 'https://loose-notes.example',
        folderId: null,
        color: '#555555',
        kind: 'article',
        status: 'ok'
      }
    ],
    articles: [],
    states: {}
  }
}

describe('parseOpml', () => {
  it('reads feeds with their folder path, flattening nested folders', () => {
    const result = parseOpml(FEEDLY)
    if (!result.ok) throw new Error(result.error)
    expect(result.title).toBe('Feedly subscriptions')
    expect(result.entries.map((e) => [e.title, e.url, e.folder])).toEqual([
      ['Grid Theory', 'https://gridtheory.example/rss', 'Design'],
      ['Type Notes', 'https://typenotes.example/feed', 'Design'],
      ['Small Studio', 'https://smallstudio.example/feed.xml', 'Design / Studios'],
      ['Field Station', 'https://fieldstation.example/atom.xml', 'Science'],
      ['Loose Feed', 'https://loose.example/rss', null]
    ])
  })

  it('lists entries it cannot import, with a reason as a code', () => {
    const result = parseOpml(FEEDLY)
    if (!result.ok) throw new Error(result.error)
    expect(result.duplicates).toBe(1)
    expect(result.invalid).toEqual([
      { title: 'Broken', reason: { code: 'not-web-address' } },
      { title: 'No address', reason: { code: 'no-feed-address' } }
    ])
  })

  it('refuses files that are not OPML', () => {
    expect(parseOpml('<rss><channel/></rss>')).toEqual({ ok: false, error: 'not-opml' })
    expect(parseOpml('not xml')).toEqual({ ok: false, error: 'not-opml' })
  })

  it('says so when an OPML file has no feeds', () => {
    expect(
      parseOpml('<opml version="2.0"><head/><body><outline text="Empty"/></body></opml>')
    ).toEqual({
      ok: false,
      error: 'empty'
    })
  })
})

describe('planImport', () => {
  it('matches folders by name, marks feeds already followed and counts the rest', () => {
    const parsed = parseOpml(FEEDLY)
    if (!parsed.ok) throw new Error(parsed.error)
    const plan = planImport(library(), parsed)
    expect(plan.counts).toEqual({ total: 5, new: 4, following: 1, invalid: 2, folders: 3 })
    const design = plan.groups.find((g) => g.name === 'Design')!
    expect(design.existingFolderId).toBe('f-design')
    expect(design.entries.find((e) => e.title === 'Grid Theory')?.following).toBe(true)
    expect(plan.groups.find((g) => g.name === 'Design / Studios')?.existingFolderId).toBeNull()
    expect(plan.groups.at(-1)).toMatchObject({ name: null })
  })
})

describe('folder matching under a Turkish default locale', () => {
  const INBOX_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head/><body>
  <outline text="INBOX" title="INBOX">
    <outline type="rss" text="Feed" xmlUrl="https://inbox.example/feed"/>
  </outline>
</body></opml>`

  it('matches an OPML folder to an existing one the same way as under the real locale', () => {
    const parsed = parseOpml(INBOX_OPML)
    if (!parsed.ok) throw new Error(parsed.error)
    const lib = (name: string): LibraryState => ({
      ...library(),
      folders: [{ id: 'f-inbox', name }]
    })
    const matchOf = (name: string): string | null | undefined =>
      planImport(lib(name), parsed).groups.find((g) => g.name === 'INBOX')?.existingFolderId

    const realInbox = matchOf('Inbox')
    const realLower = matchOf('inbox')
    expect(realInbox).toBe('f-inbox')
    expect(realLower).toBe('f-inbox')

    const lower = String.prototype.toLocaleLowerCase
    vi.spyOn(String.prototype, 'toLocaleLowerCase').mockImplementation(function (
      this: string,
      locales?: Intl.LocalesArgument
    ) {
      return lower.call(this, locales ?? 'tr')
    })
    expect('I'.toLocaleLowerCase()).toBe('ı')
    expect(matchOf('Inbox')).toBe(realInbox)
    expect(matchOf('inbox')).toBe(realLower)
  })
})

describe('applyImport', () => {
  it('adds the chosen feeds, creating only the folders that receive one', () => {
    const parsed = parseOpml(FEEDLY)
    if (!parsed.ok) throw new Error(parsed.error)
    const plan = planImport(library(), parsed)
    const chosen = new Set([
      'https://typenotes.example/feed',
      'https://fieldstation.example/atom.xml'
    ])
    const { state, added } = applyImport(library(), plan, chosen)
    expect(added.map((a) => a.url)).toEqual([...chosen])
    expect(state.folders.map((f) => f.name)).toEqual(['design', 'Science'])
    const typeNotes = state.feeds.find((f) => f.url === 'https://typenotes.example/feed')!
    expect(typeNotes.folderId).toBe('f-design')
    expect(typeNotes.title).toBe('Type Notes')
  })

  it('never adds a feed the reader already follows', () => {
    const parsed = parseOpml(FEEDLY)
    if (!parsed.ok) throw new Error(parsed.error)
    const plan = planImport(library(), parsed)
    const { state } = applyImport(library(), plan, new Set(['https://gridtheory.example/rss']))
    expect(state.feeds.filter((f) => f.url === 'https://gridtheory.example/rss')).toHaveLength(1)
  })
})

describe('serializeOpml', () => {
  afterEach(() => resetI18nForTests())

  it('keeps the export order the same whatever the interface language is', async () => {
    const NAMES = ['张', '李', '王']
    const base = library()
    const lib: LibraryState = {
      ...base,
      folders: NAMES.map((name, i) => ({ id: `f${i}`, name })),
      feeds: NAMES.map((title, i) => ({
        ...base.feeds[0],
        id: `z${i}`,
        title,
        url: `https://name${i}.example/feed`,
        folderId: `f${i}`
      }))
    }
    // A Chinese process locale: the order the export would have if it followed the OS.
    const compare = String.prototype.localeCompare
    vi.spyOn(String.prototype, 'localeCompare').mockImplementation(function (
      this: string,
      other: string
    ) {
      return compare.call(this, other, 'zh-CN')
    })
    const now = new Date('2026-11-29T10:00:00Z')

    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend({ settings: { language: 'en' } }))
    await initI18n(['en'])
    const english = serializeOpml(lib, { now })
    expect(english.indexOf('text="张"')).toBeLessThan(english.indexOf('text="李"'))
    expect(english.indexOf('text="李"')).toBeLessThan(english.indexOf('text="王"'))

    useSettingsStore().state.language = 'zh-CN'
    await vi.waitFor(() => expect(useI18n().uiLocale.value).toBe('zh-CN'))
    expect(serializeOpml(lib, { now })).toBe(english)
  })

  it('writes OPML 2.0 with folders, unfiled feeds and escaped text', () => {
    const xml = serializeOpml(library(), { now: new Date('2026-11-29T10:00:00Z') })
    expect(xml).toContain('<opml version="2.0">')
    expect(xml).toContain('<outline text="design" title="design">')
    expect(xml).toContain('xmlUrl="https://gridtheory.example/rss"')
    expect(xml).toContain('text="Loose &amp; &lt;Odd&gt; &quot;Notes&quot;"')
    expect(xml).toContain('xmlUrl="https://loose-notes.example/feed?a=1&amp;b=2"')
  })

  it('can export just some folders or some feeds', () => {
    const onlyUnfiled = serializeOpml(library(), { folderIds: [null] })
    expect(onlyUnfiled).toContain('loose-notes.example')
    expect(onlyUnfiled).not.toContain('gridtheory.example')
    const onlyGrid = serializeOpml(library(), { feedIds: ['g'] })
    expect(onlyGrid).toContain('gridtheory.example')
    expect(onlyGrid).not.toContain('loose-notes.example')
  })

  it('round-trips through the parser', () => {
    const parsed = parseOpml(serializeOpml(library()))
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.entries.map((e) => [e.url, e.folder])).toEqual([
      ['https://gridtheory.example/rss', 'design'],
      ['https://loose-notes.example/feed?a=1&b=2', null]
    ])
  })
})
describe('safety and validity', () => {
  it('flags feeds on local-network hosts so they are never imported without consent', () => {
    const parsed = parseOpml(
      '<opml version="2.0"><body><outline type="rss" text="NAS" xmlUrl="http://192.168.1.20/feed"/><outline type="rss" text="Web" xmlUrl="https://web.example/feed"/></body></opml>'
    )
    if (!parsed.ok) throw new Error(parsed.error)
    const plan = planImport(library(), parsed)
    const entries = plan.groups.flatMap((g) => g.entries)
    expect(entries.find((e) => e.title === 'NAS')?.localNetwork).toBe(true)
    expect(entries.find((e) => e.title === 'Web')?.localNetwork).toBe(false)
  })

  it('refuses a literal IPv6 feed address as not a web address', () => {
    const parsed = parseOpml(
      '<opml version="2.0"><body><outline type="rss" text="Mapped" xmlUrl="http://[::ffff:7f00:1]/feed"/></body></opml>'
    )
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.entries).toEqual([])
    expect(parsed.invalid).toEqual([{ title: 'Mapped', reason: { code: 'not-web-address' } }])
  })

  it('strips characters XML forbids, so one odd title cannot break the export', () => {
    const lib = library()
    lib.feeds[0] = { ...lib.feeds[0], title: 'Grid\u0000 Theory\u0007' }
    const xml = serializeOpml(lib)
    expect(xml).toContain('text="Grid Theory"')
    expect(parseOpml(xml).ok).toBe(true)
  })

  it('files feeds by name when their matched folder was deleted after the preview', () => {
    const parsed = parseOpml(FEEDLY)
    if (!parsed.ok) throw new Error(parsed.error)
    const plan = planImport(library(), parsed)
    const without = { ...library(), folders: [] }
    const { state } = applyImport(without, plan, new Set(['https://typenotes.example/feed']))
    const feed = state.feeds.find((f) => f.url === 'https://typenotes.example/feed')!
    expect(state.folders.find((f) => f.id === feed.folderId)?.name).toBe('Design')
  })
})
