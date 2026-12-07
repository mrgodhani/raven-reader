import './assets/main.css'
import 'vue-sonner/style.css'

import { LUCIDE_CONTEXT } from '@lucide/vue'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { initI18n } from './composables/useI18n'
import { libraryProblem } from './lib/backend'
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

// Restore the reader's settings and library before the first paint, so nothing flickers.
// The library's counts depend on which account the settings say is open, so settings go first.
await useSettingsStore(pinia).init()
await initI18n()
await useLibraryStore(pinia).init()
// Tells the main process the schedule and follows its progress.
await useRefreshStore(pinia).init()
// Tells the main process the proxy choice, now and whenever it changes.
useProxyStore(pinia).init()
// Tells the main process the AI preferences. Nothing is sent to a provider until the reader acts.
await useAiStore(pinia).init()

if (import.meta.env.DEV) {
  const { applyPreviewParams } = await import('./dev/preview')
  await applyPreviewParams(pinia, window.location.search)
}

// Tells the main process which sync accounts exist and follows their progress. After the dev preview,
// whose `?sync=` states install a fake bridge the store must talk to.
await useSyncStore(pinia).init()
// Follows application updates and tells the main process whether to check automatically. After
// the dev preview, whose `?update=` states install a fake bridge.
await useUpdateStore(pinia).init()

app.mount('#app')
announceLibraryProblem(libraryProblem).catch((error) => console.error(error))

// Make sure pending writes land before the window closes.
window.addEventListener('beforeunload', () => {
  void useSettingsStore(pinia).flush()
  void useLibraryStore(pinia).flush()
})
