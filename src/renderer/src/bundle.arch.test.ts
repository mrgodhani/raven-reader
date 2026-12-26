import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string): string => readFileSync(resolve(__dirname, file), 'utf8')

// Screens the reader doesn't need to draw the first paint load on first use, so the launch
// bundle stays small: a static import here would pull each one back into it.
describe('launch bundle', () => {
  const app = read('App.vue')
  for (const name of ['SettingsPage', 'AddFeedDialog', 'SeveralFoldersDialog']) {
    it(`App.vue loads ${name} on demand`, () => {
      expect(app).not.toMatch(new RegExp(`^import ${name} from`, 'm'))
      expect(app).toMatch(new RegExp(`import\\('@/components/[a-z]+/${name}\\.vue'\\)`))
    })
  }
})
