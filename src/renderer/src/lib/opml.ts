// OPML in and out: reading another reader's export, planning what to add, and writing ours.
import type { CodedError } from '@shared/errors'
import { foldName } from '@shared/i18n/format'
import type { Feed, LibraryMeta } from '@shared/types'
import { hostnameOf, isPrivateHost, normalizeFeedUrl } from '@shared/url'
import * as ops from './library'

export interface OpmlEntry {
  url: string
  title: string
  htmlUrl?: string
  /** Flattened folder path ("Parent / Child"), or null for top-level feeds. */
  folder: string | null
}

export interface OpmlInvalid {
  title: string
  reason: CodedError
}

export type OpmlParseResult =
  | {
      ok: true
      title?: string
      entries: OpmlEntry[]
      invalid: OpmlInvalid[]
      /** Entries left out because the file lists the same feed address more than once. */
      duplicates: number
    }
  | { ok: false; error: 'not-opml' | 'empty' }

const FEED_TYPES = new Set(['rss', 'atom', 'feed', 'rdf'])

function attr(el: Element, name: string): string {
  const lower = name.toLowerCase()
  for (const a of Array.from(el.attributes)) {
    if (a.name.toLowerCase() === lower) return a.value.trim()
  }
  return ''
}

const outlines = (el: Element): Element[] =>
  Array.from(el.children).filter((c) => c.localName === 'outline')

/** Reads an OPML 1.0/2.0 document. Nested folders flatten to "Parent / Child". */
export function parseOpml(text: string): OpmlParseResult {
  const doc = new DOMParser().parseFromString(
    text.replace(/^\uFEFF/, '').trimStart(),
    'application/xml'
  )
  if (doc.getElementsByTagName('parsererror').length) return { ok: false, error: 'not-opml' }
  const root = doc.documentElement
  const body = Array.from(root.children).find((c) => c.localName === 'body')
  if (root.localName !== 'opml' || !body) return { ok: false, error: 'not-opml' }

  const entries: OpmlEntry[] = []
  const invalid: OpmlInvalid[] = []
  const seen = new Set<string>()
  let duplicates = 0

  const walk = (parent: Element, path: string[]): void => {
    for (const outline of outlines(parent)) {
      const title = attr(outline, 'text') || attr(outline, 'title')
      const xmlUrl = attr(outline, 'xmlUrl')
      if (xmlUrl) {
        const url = normalizeFeedUrl(xmlUrl)
        if (!url) {
          invalid.push({ title: title || xmlUrl, reason: { code: 'not-web-address' } })
        } else if (seen.has(url)) {
          duplicates++
        } else {
          seen.add(url)
          const htmlUrl = normalizeFeedUrl(attr(outline, 'htmlUrl')) ?? undefined
          entries.push({
            url,
            title: title || hostnameOf(url),
            folder: path.length ? path.join(' / ') : null,
            ...(htmlUrl ? { htmlUrl } : {})
          })
        }
      } else if (FEED_TYPES.has(attr(outline, 'type').toLowerCase())) {
        invalid.push({ title: title || 'Untitled', reason: { code: 'no-feed-address' } })
      } else if (outlines(outline).length) {
        walk(outline, [...path, title || 'Untitled'])
      }
    }
  }
  walk(body, [])

  if (!entries.length && !invalid.length) return { ok: false, error: 'empty' }
  const head = Array.from(root.children).find((c) => c.localName === 'head')
  const title = head?.querySelector('title')?.textContent?.trim() || undefined
  return { ok: true, title, entries, invalid, duplicates }
}

export interface PlanEntry extends OpmlEntry {
  following: boolean
  /** The address points into the reader's own network, so it is imported only when ticked. */
  localNetwork: boolean
}

export interface PlanGroup {
  /** Folder name from the file, or null for top-level feeds. */
  name: string | null
  /** The reader's folder with the same name (case-insensitive), when one exists. */
  existingFolderId: string | null
  entries: PlanEntry[]
}

export interface ImportPlan {
  groups: PlanGroup[]
  invalid: OpmlInvalid[]
  duplicates: number
  counts: { total: number; new: number; following: number; invalid: number; folders: number }
}

export function planImport(
  lib: LibraryMeta,
  parsed: Extract<OpmlParseResult, { ok: true }>
): ImportPlan {
  const followed = new Set(lib.feeds.map((f) => f.url))
  const byName = new Map(lib.folders.map((f) => [foldName(f.name), f.id]))
  const groups = new Map<string | null, PlanGroup>()
  for (const entry of parsed.entries) {
    let group = groups.get(entry.folder)
    if (!group) {
      group = {
        name: entry.folder,
        existingFolderId: entry.folder ? (byName.get(foldName(entry.folder)) ?? null) : null,
        entries: []
      }
      groups.set(entry.folder, group)
    }
    group.entries.push({
      ...entry,
      following: followed.has(entry.url),
      localNetwork: isPrivateHost(new URL(entry.url).hostname)
    })
  }
  const ordered = [...groups.values()].sort(
    (a, b) => Number(a.name === null) - Number(b.name === null)
  )
  const all = ordered.flatMap((g) => g.entries)
  const following = all.filter((e) => e.following).length
  return {
    groups: ordered,
    invalid: parsed.invalid,
    duplicates: parsed.duplicates,
    counts: {
      total: all.length,
      new: all.length - following,
      following,
      invalid: parsed.invalid.length,
      folders: ordered.filter((g) => g.name !== null).length
    }
  }
}

/** Adds the chosen new feeds, creating a folder only when it receives at least one feed. */
export function applyImport(
  lib: LibraryMeta,
  plan: ImportPlan,
  chosen: Set<string>
): { state: LibraryMeta; added: { feedId: string; url: string }[] } {
  let state = lib
  const added: { feedId: string; url: string }[] = []
  for (const group of plan.groups) {
    const picks = group.entries.filter((e) => !e.following && chosen.has(e.url))
    if (!picks.length) continue
    let folderId: string | null = null
    if (group.name !== null) {
      const name = group.name
      // The preview's match may be stale: the folder can be renamed or deleted before import.
      // Imports go to Local, so only Local's folders can receive them.
      const localFolders = state.folders.filter((f) => !f.accountId)
      const matched = localFolders.find((f) => f.id === group.existingFolderId)
      folderId =
        matched?.id ?? localFolders.find((f) => foldName(f.name) === foldName(name))?.id ?? null
      if (!folderId) {
        const made = ops.addFolder(state, name)
        if (made.ok) {
          state = made.state
          folderId = made.id
        }
      }
    }
    for (const entry of picks) {
      const result = ops.addFeed(state, {
        url: entry.url,
        folderId,
        title: entry.title,
        siteUrl: entry.htmlUrl
      })
      if (!result.ok) continue
      state = result.state
      added.push({ feedId: result.id, url: entry.url })
    }
  }
  return { state, added }
}

// XML 1.0 forbids C0 controls other than tab, LF and CR, U+FFFE/U+FFFF and unpaired
// surrogates. One such character in a title would make the whole export unreadable.
const XML_ILLEGAL =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

const escapeXml = (s: string): string =>
  s
    .replace(XML_ILLEGAL, '')
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!
    )

function feedOutline(feed: Feed, indent: string): string {
  const title = escapeXml(feed.title)
  return `${indent}<outline type="rss" text="${title}" title="${title}" xmlUrl="${escapeXml(feed.url)}" htmlUrl="${escapeXml(feed.siteUrl)}"/>`
}

/** Writes an OPML 2.0 document for everything, some folders (null = unfiled) or some feeds. */
// Fixed to English: the same library exports the same file whatever the interface language is.
const exportOrder = new Intl.Collator('en')

export function serializeOpml(
  lib: LibraryMeta,
  options: { folderIds?: (string | null)[]; feedIds?: string[]; now?: Date } = {}
): string {
  const { folderIds, feedIds, now = new Date() } = options
  const feeds = lib.feeds
    .filter((f) =>
      feedIds ? feedIds.includes(f.id) : folderIds ? folderIds.includes(f.folderId) : true
    )
    .sort((a, b) => exportOrder.compare(a.title, b.title))
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>Raven Reader subscriptions</title>',
    `    <dateCreated>${now.toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>'
  ]
  const folders = [...lib.folders].sort((a, b) => exportOrder.compare(a.name, b.name))
  for (const folder of folders) {
    const inside = feeds.filter((f) => f.folderId === folder.id)
    if (!inside.length) continue
    const name = escapeXml(folder.name)
    lines.push(`    <outline text="${name}" title="${name}">`)
    for (const feed of inside) lines.push(feedOutline(feed, '      '))
    lines.push('    </outline>')
  }
  const known = new Set(lib.folders.map((f) => f.id))
  for (const feed of feeds.filter((f) => f.folderId === null || !known.has(f.folderId))) {
    lines.push(feedOutline(feed, '    '))
  }
  lines.push('  </body>', '</opml>', '')
  return lines.join('\n')
}
