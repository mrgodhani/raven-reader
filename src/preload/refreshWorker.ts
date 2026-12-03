import { contextBridge, ipcRenderer } from 'electron'
import type { RefreshWorkerApi } from '../shared/types'

// The hidden refresh-worker page gets only these four calls: nothing from the main bridge.
const api: RefreshWorkerApi = {
  onParse: (handler) => {
    ipcRenderer.on(
      'refresh-worker:parse',
      (_event, message: { id: number; text: string; url: string }) =>
        handler(message.id, message.text, message.url)
    )
  },
  reply: (id, result) => ipcRenderer.send('refresh-worker:result', { id, result }),
  fail: (id, message) => ipcRenderer.send('refresh-worker:result', { id, error: message }),
  ready: () => ipcRenderer.send('refresh-worker:ready')
}

contextBridge.exposeInMainWorld('refreshWorker', api)
