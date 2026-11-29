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
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  fetchText: (url, options) => ipcRenderer.invoke('net:fetch-text', url, options),
  share: (payload) => ipcRenderer.invoke('share', payload),
  openOpml: () => ipcRenderer.invoke('opml:open'),
  saveOpml: (text, suggestedName) => ipcRenderer.invoke('opml:save', text, suggestedName),
  showSavedFile: () => ipcRenderer.invoke('opml:show-saved')
}

contextBridge.exposeInMainWorld('api', api)
