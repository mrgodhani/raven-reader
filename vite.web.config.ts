// Serves the renderer in a plain browser (npm run dev:web) for previews, screenshots and design
// iteration. Outside Electron the app falls back to localStorage and has no keychain access.
import { resolve } from 'path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'
import { fetchText } from './src/main/fetch'
import { devCsp } from './vite.csp'

// dev:web has no main process, so the dev server performs fetches the way IPC would.
const devFetch: Plugin = {
  name: 'raven-dev-fetch',
  configureServer(server) {
    server.middlewares.use('/__raven/fetch', async (req, res) => {
      const remote = req.socket.remoteAddress ?? ''
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
        res.statusCode = 403
        res.end()
        return
      }
      const params = new URL(req.url ?? '', 'http://localhost').searchParams
      const result = await fetchText(params.get('url') ?? '', {
        timeoutMs: Math.min(20_000, Math.max(1_000, Number(params.get('timeoutMs')) || 15_000)),
        allowPrivate: params.get('allowPrivate') === '1',
        expect: params.get('expect') === 'page' ? 'page' : 'feed'
      })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(result))
    })
  }
}

export default defineConfig({
  root: resolve('src/renderer'),
  plugins: [vue(), tailwindcss(), devFetch, devCsp()],
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@shared': resolve('src/shared'),
      '@': resolve('src/renderer/src')
    }
  },
  server: { port: 5174, strictPort: true }
})
