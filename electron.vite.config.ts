import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { devCsp } from './vite.csp'

export default defineConfig({
  main: {
    build: {
      // Pure-JavaScript dependencies are bundled into the main file: one read instead of hundreds
      // of small ones (which are slow out of app.asar), and the bundler drops what is unused.
      // better-sqlite3 stays external: a native module can't be bundled or loaded from the asar.
      externalizeDeps: { exclude: ['undici', 'drizzle-orm', 'electron-updater'] }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        // The main bridge, and the much smaller one for the hidden refresh-worker page.
        input: {
          index: resolve('src/preload/index.ts'),
          refreshWorker: resolve('src/preload/refreshWorker.ts')
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared'),
        '@': resolve('src/renderer/src')
      }
    },
    plugins: [vue(), tailwindcss(), devCsp()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          // Parses feeds for background refresh; never shown.
          'refresh-worker': resolve('src/renderer/refresh-worker.html')
        }
      }
    }
  }
})
