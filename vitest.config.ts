import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@shared': resolve('src/shared'),
      '@': resolve('src/renderer/src')
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // Clears bridge overrides after each test (src/renderer/src/test/bridgeSetup.ts).
    setupFiles: ['src/renderer/src/test/bridgeSetup.ts'],
    // Database tests need Electron's Node for the native module: `npm run test:db`.
    exclude: [
      'src/main/db/**',
      'src/main/sync/adapterEdits.test.ts',
      'src/main/sync/arrivals.test.ts',
      'src/main/sync/engine.test.ts',
      'src/main/sync/manage.test.ts',
      'src/main/sync/sendEdits.test.ts',
      'src/main/sync/service.test.ts',
      'node_modules/**'
    ],
    restoreMocks: true
  }
})
