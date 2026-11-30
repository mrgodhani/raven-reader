import type en from './catalogs/en.json'
import { isolate } from './bidi'

export const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const
export type PluralCategory = (typeof PLURAL_CATEGORIES)[number]

/** A plural message: one form per CLDR category the language uses, `other` always present. */
export type PluralForms = Readonly<Partial<Record<PluralCategory, string>> & { other: string }>

// An object whose keys are all CLDR categories, `other` among them, is a plural message;
// any other object is a group. So a group must never consist of category names only.
type IsPlural<T> = T extends { other: string }
  ? [Exclude<keyof T, PluralCategory>] extends [never]
    ? true
    : false
  : false

type Leaves<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : IsPlural<T[K]> extends true
      ? `${Prefix}${K}`
      : T[K] extends object
        ? Leaves<T[K], `${Prefix}${K}.`>
        : never
}[keyof T & string]

type Localized<T> = {
  readonly [K in keyof T]: T[K] extends string
    ? string
    : IsPlural<T[K]> extends true
      ? PluralForms
      : Localized<T[K]>
}

type PartialLocalized<T> = {
  readonly [K in keyof T]?: T[K] extends string
    ? string
    : IsPlural<T[K]> extends true
      ? PluralForms
      : PartialLocalized<T[K]>
}

/** The English catalog's own type: the source of every key. */
export type SourceCatalog = typeof en
/** A complete catalog in any language: English's keys, with the language's own plural categories. */
export type Catalog = Localized<SourceCatalog>
/** A catalog that may lack keys, which then fall back to English. */
export type PartialCatalog = PartialLocalized<SourceCatalog>
/** Dotted path of every message in `en.json`, plural messages included. */
export type MessageKey = Leaves<SourceCatalog>

export type Params = Readonly<Record<string, string | number>>

/** A message to translate later, so modules can return copy without knowing the language. */
export interface Message {
  readonly key: MessageKey
  readonly params?: Params
}

export interface Translate {
  (key: MessageKey, params?: Params): string
  (message: Message): string
}

export interface TranslatorOptions {
  /** The formatting locale (see `formattingLocale`): it picks plural forms and formats numbers. */
  readonly locale: string
  /** The language's direction (default `ltr`): in `rtl` every filled value is isolated. */
  readonly dir?: 'ltr' | 'rtl'
  readonly catalog: PartialCatalog
  /** The English catalog, used for any key `catalog` lacks. */
  readonly fallback: Catalog
  /** Told once per key that `catalog` lacks, or that no catalog has. */
  readonly onMissing?: (key: string, locale: string) => void
}

const PLACEHOLDER = /\{(\w+)\}/g

export function msg(key: MessageKey, params?: Params): Message {
  return params === undefined ? { key } : { key, params }
}

export function isPluralForms(value: unknown): value is PluralForms {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return (
    typeof (value as { other?: unknown }).other === 'string' &&
    entries.every(
      ([name, text]) =>
        (PLURAL_CATEGORIES as readonly string[]).includes(name) && typeof text === 'string'
    )
  )
}

type Leaf = string | PluralForms

function flatten(tree: unknown, prefix = '', out = new Map<string, Leaf>()): Map<string, Leaf> {
  if (typeof tree !== 'object' || tree === null || Array.isArray(tree)) return out
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix + name
    if (typeof value === 'string' || isPluralForms(value)) out.set(key, value)
    else flatten(value, `${key}.`, out)
  }
  return out
}

/**
 * Looks messages up by key, fills `{name}` placeholders and picks plural forms. A
 * filled value is wrapped in Unicode bidi isolates when that can matter (see `isolate`), so a
 * name in one script can't reorder the sentence around it. `t` never throws: a missing key falls back to English, then to
 * the key itself. A malformed `locale` tag throws a RangeError here, at creation.
 */
export function createTranslator(options: TranslatorOptions): Translate {
  const { locale, onMissing, dir = 'ltr' } = options
  const numbers = new Intl.NumberFormat(locale)
  const plurals = new Intl.PluralRules(locale)
  const own = flatten(options.catalog)
  const english = flatten(options.fallback)
  const reported = new Set<string>()

  function report(key: string): void {
    if (!onMissing || reported.has(key)) return
    reported.add(key)
    onMissing(key, locale)
  }

  function fill(key: string, template: string, params: Params): string {
    return template.replace(PLACEHOLDER, (whole, name: string) => {
      const value = Object.hasOwn(params, name) ? params[name] : undefined
      if (typeof value === 'number') return isolate(numbers.format(value), dir)
      if (typeof value === 'string') return isolate(value, dir)
      report(`${key}#${name}`)
      return whole
    })
  }

  function pick(forms: PluralForms, count: unknown): string {
    if (typeof count !== 'number') return forms.other
    return forms[plurals.select(count)] ?? forms.other
  }

  function t(keyOrMessage: MessageKey | Message, params?: Params): string {
    const message = typeof keyOrMessage === 'string' ? { key: keyOrMessage, params } : keyOrMessage
    const values = message.params ?? {}
    let leaf = own.get(message.key)
    if (leaf === undefined) {
      report(message.key)
      leaf = english.get(message.key)
      if (leaf === undefined) return message.key
    }
    return fill(message.key, typeof leaf === 'string' ? leaf : pick(leaf, values.count), values)
  }

  return t
}
