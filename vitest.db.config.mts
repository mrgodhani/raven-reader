import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

// Same database tests as `npm test`, run under Electron's own Node (`npm run test:db`) to prove
// the native module works in the runtime the app ships with.
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    globals: true,
    environment: 'node',
    // The sync engine's and sync service's tests write to a real database too.
    include: [
      'src/main/db/**/*.test.ts',
      'src/main/sync/adapterEdits.test.ts',
      'src/main/sync/arrivals.test.ts',
      'src/main/sync/engine.test.ts',
      'src/main/sync/manage.test.ts',
      'src/main/sync/sendEdits.test.ts',
      'src/main/sync/service.test.ts'
    ],
    // One file at a time, so the performance gates aren't measured while other files compete for the CPU.
    fileParallelism: false,
    restoreMocks: true
  }
})
