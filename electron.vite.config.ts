import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {},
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
    plugins: [vue(), tailwindcss()],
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
