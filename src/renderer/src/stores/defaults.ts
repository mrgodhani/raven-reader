import { aiSlice, proxySlice, refreshSlice, updatesSlice } from '@shared/settingsMirror'
import type { LibraryState, Settings } from '@shared/types'

export const FONT_SIZE = { min: 14, max: 24, default: 18 } as const

export function defaultSettings(): Settings {
  return {
    version: 1,
    theme: 'system',
    language: 'system',
    list: { showSummary: true, showThumbnail: true, showFeed: true, showReadingTime: true },
    reader: { fontSize: FONT_SIZE.default },
    refresh: refreshSlice.defaults(),
    ai: aiSlice.defaults(),
    proxy: proxySlice.defaults(),
    updates: updatesSlice.defaults(),
    accounts: [],
    account: 'local',
    layout: { sidebar: 18, list: 30 },
    unreadOnly: false
  }
}

export function emptyLibrary(): LibraryState {
  return { version: 1, seeded: false, folders: [], feeds: [], articles: [], states: {} }
}
