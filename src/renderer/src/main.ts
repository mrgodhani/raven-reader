import './assets/main.css'
import 'vue-sonner/style.css'

import { LUCIDE_CONTEXT } from '@lucide/vue'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { initI18n } from './composables/useI18n'
import { libraryProblem } from './lib/backend'
import { runStartup } from './lib/startup'
import { useLibraryStore } from './stores/library'
import { useAiStore } from './stores/ai'
import { useProxyStore } from './stores/proxy'
import { useRefreshStore } from './stores/refresh'
import { announceLibraryProblem } from './stores/saveNotice'
import { useSettingsStore } from './stores/settings'
import { useSyncStore } from './stores/sync'
import { useUpdateStore } from './stores/update'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
// One icon weight everywhere: a slightly finer line than lucide's default 2.
app.provide(LUCIDE_CONTEXT, { strokeWidth: 1.75 })

// Only the settings, the language and the library are needed to draw the reader, so the app
// mounts as soon as they are in; the stores that talk to the main process start after it (see
// `runStartup`). The library's counts depend on which account the settings say is open, so
// settings go first. A development preview sets up its state before anything shows.
await runStartup(
  {
    settings: () => useSettingsStore(pinia).init(),
    i18n: () => initI18n(),
    library: () => useLibraryStore(pinia).init(),
    // Tells the main process the schedule and follows its progress.
    refresh: () => useRefreshStore(pinia).init(),
    // Tells the main process the proxy choice, now and whenever it changes.
    proxy: async () => useProxyStore(pinia).init(),
    // Tells the main process the AI preferences. Nothing is sent to a provider until the reader acts.
    ai: () => useAiStore(pinia).init(),
    preview: import.meta.env.DEV
      ? async () => {
          const { applyPreviewParams } = await import('./dev/preview')
          await applyPreviewParams(pinia, window.location.search)
        }
      : undefined,
    // Tells the main process which sync accounts exist and follows their progress. After the dev
    // preview, whose `?sync=` states install a fake bridge the store must talk to.
    sync: () => useSyncStore(pinia).init(),
    // Follows application updates and tells the main process whether to check automatically. After
    // the dev preview, whose `?update=` states install a fake bridge.
    update: () => useUpdateStore(pinia).init(),
    mount: () => {
      app.mount('#app')
      // Read by the main process when `RAVEN_STARTUP_TRACE=1`, to time the first render.
      console.debug('[raven] mounted')
    }
  },
  { backgroundAfterMount: !import.meta.env.DEV }
)
announceLibraryProblem(libraryProblem).catch((error) => console.error(error))

// Make sure pending writes land before the window closes.
window.addEventListener('beforeunload', () => {
  void useSettingsStore(pinia).flush()
  void useLibraryStore(pinia).flush()
})
