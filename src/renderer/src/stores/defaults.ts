import { defaultAiPrefs } from '@shared/ai/types'
import type { LibraryState, Settings } from '@shared/types'

export const FONT_SIZE = { min: 14, max: 24, default: 18 } as const

export function defaultSettings(): Settings {
  return {
    version: 1,
    theme: 'system',
    language: 'system',
    list: { showSummary: true, showThumbnail: true, showFeed: true, showReadingTime: true },
    reader: { fontSize: FONT_SIZE.default },
    refresh: { mode: 'interval', intervalMinutes: 30, cron: '0 7 * * *', keepRunning: true },
    ai: defaultAiPrefs(),
    proxy: {
      mode: 'none',
      protocol: 'http',
      host: '',
      port: null,
      username: '',
      hasPassword: false,
      bypass: 'localhost, 127.0.0.1'
    },
    updates: { autoCheck: true },
    accounts: [],
    account: 'local',
    layout: { sidebar: 18, list: 30 },
    unreadOnly: false
  }
}

export function emptyLibrary(): LibraryState {
  return { version: 1, seeded: false, folders: [], feeds: [], articles: [], states: {} }
}
