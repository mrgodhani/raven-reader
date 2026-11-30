import { afterEach, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { resetI18nForTests } from '@/composables/useI18n'

/** Call at the top of a test file that switches languages: a fresh Pinia and English each test. */
export function useI18nTestReset(): void {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetI18nForTests()
  })
  afterEach(() => resetI18nForTests())
}
