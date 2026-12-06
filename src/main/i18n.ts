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

/**
 * The OS's preferred languages, read once at startup. This runs before the app is ready, where only
 * Linux has been checked, so a failure means no languages (English) rather than a launch that fails.
 */
export function readPreferredLanguages(read: () => readonly string[]): string[] {
  try {
    return [...read()]
  } catch (error) {
    console.error('Could not read the OS languages at startup', error)
    return []
  }
}

/** A chosen language as it is; System through the OS's preferred languages. */
export function resolveStartupLocale(
  language: SavedLanguage,
  preferred: readonly string[]
): LocaleCode {
  return language === 'system' ? resolveSystemLocale(preferred) : language
}

const translators = new Map<LocaleCode, Translate>()

/** A translator for one of the fifteen bundled languages. English fills any gap. */
export function translatorFor(code: LocaleCode): Translate {
  let t = translators.get(code)
  if (!t) {
    t = createTranslator({
      locale: code,
      dir: localeInfo(code).dir,
      catalog: bundledCatalogs[code],
      fallback: bundledCatalogs.en
    })
    translators.set(code, t)
  }
  return t
}

export interface MainLanguage {
  code(): LocaleCode
  /** Switches the language. Returns false when it is already current. */
  set(code: LocaleCode): boolean
  /** Translates in whichever language is current at the time of the call. */
  t: Translate
}

/** The language the main process is showing now, for dialogs raised long after startup. */
export function createMainLanguage(initial: LocaleCode): MainLanguage {
  let current = initial
  const t = ((...args: Parameters<Translate>) => translatorFor(current)(...args)) as Translate
  return {
    code: () => current,
    set(code) {
      if (code === current) return false
      current = code
      return true
    },
    t
  }
}

/** The names Chromium knows its own interface languages by. */
export function chromiumLocale(code: LocaleCode): string {
  return code === 'en' ? 'en-US' : code
}

/**
 * On Linux, tells Chromium which language to use for its built-in text (the native video control
 * tooltips, form validation bubbles). `--lang` alone isn't enough: Chromium reads the LANGUAGE
 * environment variable ahead of it, and many distributions set that, so it is replaced too.
 * That makes `app.getPreferredSystemLanguages()` report the new value afterwards, so the OS
 * languages must be read before this runs. Call it before the app is ready.
 */
export function applyChromiumLanguage(
  code: LocaleCode,
  commandLine: { appendSwitch(name: string, value?: string): void },
  env: Record<string, string | undefined>
): void {
  const locale = chromiumLocale(code)
  commandLine.appendSwitch('lang', locale)
  if (env.LANGUAGE !== undefined) env.LANGUAGE = locale
}
