// The main process's own view of the interface language: what it starts in (read before any window
// exists) and the translator for the menu bar and the startup error box. No Electron imports, so
// it is tested in plain Node.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundledCatalogs } from '../shared/i18n/catalogs/bundled'
import { isLocaleCode, localeInfo, type LocaleCode } from '../shared/i18n/locales'
import { isPseudoCode } from '../shared/i18n/pseudo'
import { resolveSystemLocale } from '../shared/i18n/resolve'
import { createTranslator, type Translate } from '../shared/i18n/translate'

export type SavedLanguage = 'system' | LocaleCode

/**
 * The `language` setting, read synchronously from `settings.json` so the menu and the first window
 * are built in the right language. The settings store reads asynchronously, which is too late.
 * A missing or damaged file, or a value Raven doesn't know, means System. A development
 * pseudo-language shows as English here: the main process has real languages only.
 */
export function readSavedLanguage(userDataDir: string): SavedLanguage {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataDir, 'raven', 'settings.json'), 'utf8')
    )
    const language = (parsed as { language?: unknown } | null)?.language
    if (language === 'system') return 'system'
    if (isLocaleCode(language)) return language
    if (isPseudoCode(language)) return 'en'
  } catch {
    // no file yet, or not valid JSON: start from System
  }
  return 'system'
}

/** A chosen language as it is; System through the OS's preferred languages. */
export function resolveStartupLocale(
  language: SavedLanguage,
  preferred: readonly string[]
): LocaleCode {
  return language === 'system' ? resolveSystemLocale(preferred) : language
}

/** A translator for one of the fifteen bundled languages. English fills any gap. */
export function translatorFor(code: LocaleCode): Translate {
  return createTranslator({
    locale: code,
    dir: localeInfo(code).dir,
    catalog: bundledCatalogs[code],
    fallback: bundledCatalogs.en
  })
}
