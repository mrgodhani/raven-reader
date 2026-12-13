import { computed, shallowRef, watch, type ComputedRef, type WatchHandle } from 'vue'
import { catalogLoaders } from '@shared/i18n/catalogs'
import en from '@shared/i18n/catalogs/en.json'
import { createFormatters, type Formatters } from '@shared/i18n/format'
import { localeInfo, type LocaleCode } from '@shared/i18n/locales'
import { PSEUDO_LOCALES, isPseudoCode, pseudoCatalog, type UiLocale } from '@shared/i18n/pseudo'
import { formattingLocale, resolveSystemLocale } from '@shared/i18n/resolve'
import {
  createTranslator,
  type Catalog,
  type Message,
  type MessageKey,
  type Params,
  type Segment,
  type Translate,
  type Translator
} from '@shared/i18n/translate'
import type { Settings } from '@shared/types'
import * as backend from '@/lib/backend'
import { bridge } from '@/lib/bridge/port'
import { useSettingsStore } from '@/stores/settings'

type Direction = 'ltr' | 'rtl'

interface ActiveLanguage {
  readonly translator: Translator
  readonly formatters: Formatters
  readonly uiLocale: UiLocale
  readonly locale: string
  readonly dir: Direction
}

const fallback: Catalog = en

function englishHas(key: string): boolean {
  let node: unknown = fallback
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, part)) return false
    node = (node as Record<string, unknown>)[part]
  }
  return node !== undefined
}

function onMissing(key: string, locale: string): void {
  if (!import.meta.env.DEV) return
  const [message, placeholder] = key.split('#')
  if (placeholder !== undefined) {
    console.warn(`[i18n] "${message}" has no value for {${placeholder}}.`)
  } else if (englishHas(key)) {
    console.warn(`[i18n] "${locale}" has no text for "${key}"; showing English.`)
  } else {
    console.warn(`[i18n] No text for "${key}" in "${locale}" or English; showing the key.`)
  }
}

function build(uiLocale: UiLocale, catalog: Catalog, preferred: readonly string[]): ActiveLanguage {
  // A pseudo-locale formats and pluralises as English whatever the OS prefers.
  const pseudo = PSEUDO_LOCALES.find((p) => p.code === uiLocale)
  const locale = pseudo ? 'en' : formattingLocale(uiLocale as LocaleCode, preferred)
  const { dir } = pseudo ?? localeInfo(uiLocale as LocaleCode)
  return {
    translator: createTranslator({ locale, dir, catalog, fallback, onMissing }),
    formatters: createFormatters(locale, dir),
    uiLocale,
    locale,
    dir
  }
}

function initial(): ActiveLanguage {
  return build('en', fallback, [])
}

const active = shallowRef<ActiveLanguage>(initial())
const preferred = shallowRef<readonly string[]>([])
let latestRequest = 0
let stopWatching: WatchHandle | null = null

function applyToDocument({ uiLocale, dir }: ActiveLanguage): void {
  document.documentElement.lang = isPseudoCode(uiLocale) ? 'en' : uiLocale
  document.documentElement.dir = dir
}

async function activate(language: Settings['language']): Promise<void> {
  const request = ++latestRequest
  const uiLocale: UiLocale = language === 'system' ? resolveSystemLocale(preferred.value) : language
  let next: ActiveLanguage
  try {
    const catalog = isPseudoCode(uiLocale)
      ? pseudoCatalog(fallback, uiLocale)
      : uiLocale === 'en'
        ? fallback
        : await catalogLoaders[uiLocale]()
    next = build(uiLocale, catalog, preferred.value)
  } catch (error) {
    if (request === latestRequest) console.error(`Could not load the "${uiLocale}" language`, error)
    return
  }
  if (request !== latestRequest) return
  active.value = next
  applyToDocument(next)
  // Fire and forget: the main process only needs to know, and a failure must not undo the switch.
  bridge()
    .language.set(isPseudoCode(uiLocale) ? 'en' : uiLocale)
    .catch((error) => console.error('Could not tell the main process the language', error))
}

/**
 * Loads the catalog the `language` setting calls for and keeps it in step with the setting.
 * Await it after the settings store is ready and before mounting, so nothing paints in the
 * wrong language. The OS's languages are read once, here (or passed in, for tests), and kept for
 * every later switch.
 */
export async function initI18n(languages?: readonly string[]): Promise<void> {
  preferred.value = languages ?? (await backend.preferredLanguages())
  const settings = useSettingsStore()
  stopWatching?.()
  await activate(settings.state.language)
  stopWatching = watch(
    () => settings.state.language,
    (language) => void activate(language)
  )
}

/**
 * Switches to `code` for this session only: the saved setting is left alone, so nothing is
 * persisted. It counts as the latest choice, and resolves once the language is in place.
 */
export function setSessionLanguage(code: UiLocale): Promise<void> {
  return activate(code)
}

/** Puts the module back to its first state, so tests don't see each other's language. */
export function resetI18nForTests(): void {
  stopWatching?.()
  stopWatching = null
  latestRequest++
  preferred.value = []
  active.value = initial()
  applyToDocument(active.value)
}

export interface I18n {
  /** Reactive: reading it in a template or computed re-runs when the language changes. */
  readonly t: Translate
  /** Like `t` for messages with `{#name}…{/name}` tag pairs; read by `<Trans>`. */
  readonly segments: (key: MessageKey, params?: Params) => Segment[]
  readonly locale: ComputedRef<string>
  readonly uiLocale: ComputedRef<UiLocale>
  /** The language System would pick from the OS's languages, whatever is chosen now. */
  readonly systemLocale: ComputedRef<LocaleCode>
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

function segments(key: MessageKey, params?: Params): Segment[] {
  return active.value.translator.segments(key, params)
}

export function useI18n(): I18n {
  return {
    t,
    segments,
    locale: computed(() => active.value.locale),
    uiLocale: computed(() => active.value.uiLocale),
    systemLocale: computed(() => resolveSystemLocale(preferred.value)),
    dir: computed(() => active.value.dir),
    format: computed(() => active.value.formatters),
    language: computed(() => useSettingsStore().state.language)
  }
}
