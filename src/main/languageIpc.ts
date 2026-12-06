// The two language calls the renderer may make. Kept free of Electron imports so it can be
// tested in plain Node; ipc.ts registers these on ipcMain.
import { isLocaleCode, type LocaleCode } from '../shared/i18n/locales'

const MAX_LANGUAGES = 20

export interface LanguageHandlers {
  preferredLanguages(): string[]
  setLanguage(code: unknown): void
}

export function createLanguageHandlers(options: {
  preferred: () => readonly string[]
  onLanguage?: (code: LocaleCode) => void
}): LanguageHandlers {
  return {
    preferredLanguages() {
      try {
        return (options.preferred() as readonly unknown[])
          .filter((l): l is string => typeof l === 'string' && l !== '')
          .slice(0, MAX_LANGUAGES)
      } catch (error) {
        console.error('Could not read the OS languages', error)
        return []
      }
    },
    setLanguage(code) {
      if (!isLocaleCode(code)) throw new Error('Invalid language')
      options.onLanguage?.(code)
    }
  }
}
