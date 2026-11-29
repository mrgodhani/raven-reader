import './assets/main.css'
import 'vue-sonner/style.css'

import { LUCIDE_CONTEXT } from '@lucide/vue'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { useLibraryStore } from './stores/library'
import { useSettingsStore } from './stores/settings'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
// One icon weight everywhere: a slightly finer line than lucide's default 2.
app.provide(LUCIDE_CONTEXT, { strokeWidth: 1.75 })

// Restore the reader's settings and library before the first paint, so nothing flickers.
await Promise.all([useSettingsStore(pinia).init(), useLibraryStore(pinia).init()])

if (import.meta.env.DEV) {
  const { applyPreviewParams } = await import('./dev/preview')
  await applyPreviewParams(pinia, window.location.search)
}

app.mount('#app')

// Make sure pending writes land before the window closes.
window.addEventListener('beforeunload', () => {
  void useSettingsStore(pinia).flush()
  void useLibraryStore(pinia).flush()
})
