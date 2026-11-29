import { computed, shallowRef, watch, type ComputedRef, type WatchHandle } from 'vue'
import { catalogLoaders } from '@shared/i18n/catalogs'
import en from '@shared/i18n/catalogs/en.json'
import { createFormatters, type Formatters } from '@shared/i18n/format'
import { localeInfo, type LocaleCode } from '@shared/i18n/locales'
import { formattingLocale, resolveSystemLocale } from '@shared/i18n/resolve'
import {
  createTranslator,
  type Catalog,
  type Message,
  type MessageKey,
  type Params,
  type Translate
} from '@shared/i18n/translate'
import type { Settings } from '@shared/types'
import { useSettingsStore } from '@/stores/settings'

type Direction = 'ltr' | 'rtl'

interface ActiveLanguage {
  readonly translator: Translate
  readonly formatters: Formatters
  readonly uiLocale: LocaleCode
  readonly locale: string
  readonly dir: Direction
}

/** The OS's preferred languages, most preferred first. Task 4 swaps this for the bridge. */
export function preferredLanguages(): readonly string[] {
  return navigator.languages
}

const fallback: Catalog = en

function onMissing(key: string, locale: string): void {
  if (import.meta.env.DEV) console.warn(`[i18n] No "${locale}" or English text for "${key}".`)
}

function build(
  uiLocale: LocaleCode,
  catalog: Catalog,
  preferred: readonly string[]
): ActiveLanguage {
  const locale = formattingLocale(uiLocale, preferred)
  return {
    translator: createTranslator({ locale, catalog, fallback, onMissing }),
    formatters: createFormatters(locale),
    uiLocale,
    locale,
    dir: localeInfo(uiLocale).dir
  }
}

function initial(): ActiveLanguage {
  return build('en', fallback, [])
}

const active = shallowRef<ActiveLanguage>(initial())
let source: () => readonly string[] = preferredLanguages
let latestRequest = 0
let stopWatching: WatchHandle | null = null

function applyToDocument({ uiLocale, dir }: ActiveLanguage): void {
  document.documentElement.lang = uiLocale
  document.documentElement.dir = dir
}

async function activate(language: Settings['language']): Promise<void> {
  const request = ++latestRequest
  const preferred = source()
  const uiLocale = language === 'system' ? resolveSystemLocale(preferred) : language
  let next: ActiveLanguage
  try {
    const catalog = uiLocale === 'en' ? fallback : await catalogLoaders[uiLocale]()
    next = build(uiLocale, catalog, preferred)
  } catch (error) {
    if (request === latestRequest) console.error(`Could not load the "${uiLocale}" language`, error)
    return
  }
  if (request !== latestRequest) return
  active.value = next
  applyToDocument(next)
}

/**
 * Loads the catalog the `language` setting calls for and keeps it in step with the setting.
 * Await it after the settings store is ready and before mounting, so nothing paints in the
 * wrong language. `preferred` is where System reads the OS's languages from.
 */
export async function initI18n(
  preferred: () => readonly string[] = preferredLanguages
): Promise<void> {
  source = preferred
  const settings = useSettingsStore()
  stopWatching?.()
  await activate(settings.state.language)
  stopWatching = watch(
    () => settings.state.language,
    (language) => void activate(language)
  )
}

/** Puts the module back to its first state, so tests don't see each other's language. */
export function resetI18nForTests(): void {
  stopWatching?.()
  stopWatching = null
  latestRequest++
  source = preferredLanguages
  active.value = initial()
  applyToDocument(active.value)
}

export interface I18n {
  /** Reactive: reading it in a template or computed re-runs when the language changes. */
  readonly t: Translate
  readonly locale: ComputedRef<string>
  readonly uiLocale: ComputedRef<LocaleCode>
  readonly dir: ComputedRef<Direction>
  readonly format: ComputedRef<Formatters>
  readonly language: ComputedRef<Settings['language']>
}

function t(keyOrMessage: MessageKey | Message, params?: Params): string {
  const { translator } = active.value
  return typeof keyOrMessage === 'string'
    ? translator(keyOrMessage, params)
    : translator(keyOrMessage)
}

export function useI18n(): I18n {
  const settings = useSettingsStore()
  return {
    t,
    locale: computed(() => active.value.locale),
    uiLocale: computed(() => active.value.uiLocale),
    dir: computed(() => active.value.dir),
    format: computed(() => active.value.formatters),
    language: computed(() => settings.state.language)
  }
}
