import type { LocaleCode } from '../locales'
import type { Catalog } from '../translate'
import en from './en.json'

export type { Catalog, SourceCatalog } from '../translate'

/**
 * One loader per language. English is always bundled; the others are split per language
 * and load on demand. Typing each as a `Catalog` makes a file that lacks a key fail typecheck.
 */
export const catalogLoaders: Record<LocaleCode, () => Promise<Catalog>> = {
  ca: () => import('./ca.json').then((m) => m.default),
  de: () => import('./de.json').then((m) => m.default),
  en: () => Promise.resolve(en),
  es: () => import('./es.json').then((m) => m.default),
  fr: () => import('./fr.json').then((m) => m.default),
  it: () => import('./it.json').then((m) => m.default),
  nl: () => import('./nl.json').then((m) => m.default),
  pl: () => import('./pl.json').then((m) => m.default),
  'pt-BR': () => import('./pt-BR.json').then((m) => m.default),
  tr: () => import('./tr.json').then((m) => m.default),
  ru: () => import('./ru.json').then((m) => m.default),
  ar: () => import('./ar.json').then((m) => m.default),
  ja: () => import('./ja.json').then((m) => m.default),
  'zh-CN': () => import('./zh-CN.json').then((m) => m.default),
  'zh-TW': () => import('./zh-TW.json').then((m) => m.default)
}
