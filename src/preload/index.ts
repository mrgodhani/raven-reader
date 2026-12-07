import { contextBridge, ipcRenderer } from 'electron'
import type { RavenApi } from '../shared/types'

// A narrow, typed bridge. The renderer never gets raw ipcRenderer or Node access.
const api: RavenApi = {
  platform: process.platform,
  store: {
    read: (key) => ipcRenderer.invoke('store:read', key),
    write: (key, value) => ipcRenderer.invoke('store:write', key, value)
  },
  secrets: {
    set: (name, value) => ipcRenderer.invoke('secrets:set', name, value),
    has: (name) => ipcRenderer.invoke('secrets:has', name),
    delete: (name) => ipcRenderer.invoke('secrets:delete', name)
  },
  library: {
    loadMeta: () => ipcRenderer.invoke('library:loadMeta'),
    applyMetaChange: (change) => ipcRenderer.invoke('library:applyMetaChange', change),
    counts: (query) => ipcRenderer.invoke('library:counts', query),
    page: (query) => ipcRenderer.invoke('library:page', query),
    get: (id) => ipcRenderer.invoke('library:get', id),
    setRead: (ids, read) => ipcRenderer.invoke('library:setRead', ids, read),
    toggleFavourite: (id) => ipcRenderer.invoke('library:toggleFavourite', id),
    setFullContent: (id, html) => ipcRenderer.invoke('library:setFullContent', id, html),
    markAllRead: (filter) => ipcRenderer.invoke('library:markAllRead', filter),
    importItems: (feedId, items) => ipcRenderer.invoke('library:importItems', feedId, items),
    applyFeedCheck: (check) => ipcRenderer.invoke('library:applyFeedCheck', check),
    refreshableFeeds: () => ipcRenderer.invoke('library:refreshableFeeds'),
    lastRefreshAt: () => ipcRenderer.invoke('library:lastRefreshAt'),
    setLastRefreshAt: (iso) => ipcRenderer.invoke('library:setLastRefreshAt', iso),
    removeAccountData: (accountId) => ipcRenderer.invoke('library:removeAccountData', accountId)
  },
  refresh: {
    now: () => ipcRenderer.invoke('refresh:now'),
    status: () => ipcRenderer.invoke('refresh:status'),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: Parameters<typeof listener>[0]): void =>
        listener(status)
      ipcRenderer.on('refresh:status', handler)
      return () => {
        ipcRenderer.removeListener('refresh:status', handler)
      }
    },
    setPrefs: (prefs) => ipcRenderer.invoke('refresh:setPrefs', prefs)
  },
  proxy: {
    setPrefs: (prefs) => ipcRenderer.invoke('proxy:setPrefs', prefs)
  },
  update: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    setPrefs: (prefs) => ipcRenderer.invoke('update:setPrefs', prefs),
    openReleasePage: () => ipcRenderer.invoke('update:openReleasePage'),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: Parameters<typeof listener>[0]): void =>
        listener(status)
      ipcRenderer.on('update:status', handler)
      return () => {
        ipcRenderer.removeListener('update:status', handler)
      }
    }
  },
  ai: {
    status: () => ipcRenderer.invoke('ai:status'),
    setPrefs: (prefs) => ipcRenderer.invoke('ai:setPrefs', prefs),
    saveKey: (provider, key) => ipcRenderer.invoke('ai:saveKey', provider, key),
    removeKey: (provider) => ipcRenderer.invoke('ai:removeKey', provider),
    listModels: (provider) => ipcRenderer.invoke('ai:listModels', provider),
    test: () => ipcRenderer.invoke('ai:test'),
    start: (job) => ipcRenderer.invoke('ai:start', job),
    cancel: (jobId) => ipcRenderer.invoke('ai:cancel', jobId),
    digestLatest: (request) => ipcRenderer.invoke('ai:digestLatest', request),
    summaryFor: (articleId) => ipcRenderer.invoke('ai:summaryFor', articleId),
    onJob: (listener) => {
      const handler = (_event: unknown, job: Parameters<typeof listener>[0]): void => listener(job)
      ipcRenderer.on('ai:job', handler)
      return () => {
        ipcRenderer.removeListener('ai:job', handler)
      }
    }
  },
  sync: {
    verifyAndSave: (input) => ipcRenderer.invoke('sync:verifyAndSave', input),
    syncNow: (accountId) => ipcRenderer.invoke('sync:syncNow', accountId),
    status: () => ipcRenderer.invoke('sync:status'),
    setAccounts: (accounts) => ipcRenderer.invoke('sync:setAccounts', accounts),
    onStatus: (listener) => {
      const handler = (_event: unknown, status: Parameters<typeof listener>[0]): void =>
        listener(status)
      ipcRenderer.on('sync:status', handler)
      return () => {
        ipcRenderer.removeListener('sync:status', handler)
      }
    }
  },
  libraryProblem: () => ipcRenderer.invoke('library:problem'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  fetchText: (url, options) => ipcRenderer.invoke('net:fetch-text', url, options),
  share: (payload) => ipcRenderer.invoke('share', payload),
  openOpml: () => ipcRenderer.invoke('opml:open'),
  saveOpml: (text, suggestedName) => ipcRenderer.invoke('opml:save', text, suggestedName),
  showSavedFile: () => ipcRenderer.invoke('opml:show-saved'),
  preferredLanguages: () => ipcRenderer.invoke('language:preferred'),
  setLanguage: (code) => ipcRenderer.invoke('language:set', code)
}

contextBridge.exposeInMainWorld('api', api)
