import { contextBridge, ipcRenderer } from 'electron'
import type { RavenApi } from '../shared/types'
import { BRIDGE } from '../shared/bridge/capabilities'
import { exposeBridge } from '../shared/bridge/expose'

// A narrow, typed bridge. The renderer never gets raw ipcRenderer or Node access.
const api: RavenApi = {
  platform: process.platform,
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
    removeAccountData: (accountId) => ipcRenderer.invoke('library:removeAccountData', accountId),
    rules: () => ipcRenderer.invoke('library:rules'),
    saveRule: (rule) => ipcRenderer.invoke('library:saveRule', rule),
    deleteRule: (id) => ipcRenderer.invoke('library:deleteRule', id),
    previewRule: (rule, since) => ipcRenderer.invoke('library:previewRule', rule, since)
  },
  // Generated from the declarations; the rest move onto the form one capability at a time.
  ...exposeBridge(ipcRenderer, BRIDGE),
  libraryProblem: () => ipcRenderer.invoke('library:problem')
}

contextBridge.exposeInMainWorld('api', api)
