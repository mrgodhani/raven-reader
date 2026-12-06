import type { LocaleCode } from './locales'
import type { Catalog } from './translate'

/** Development-only languages for catching untranslated text, clipping and mirroring. */
export const PSEUDO_LOCALES = [
  { code: 'en-XA', label: 'Pseudo (long)', dir: 'ltr' },
  { code: 'ar-XB', label: 'Pseudo (RTL)', dir: 'rtl' }
] as const

export type PseudoCode = (typeof PSEUDO_LOCALES)[number]['code']
/** Every language the interface can be in: the 15 real ones and the two pseudo-locales. */
export type UiLocale = LocaleCode | PseudoCode

export function isPseudoCode(value: unknown): value is PseudoCode {
  return typeof value === 'string' && PSEUDO_LOCALES.some((p) => p.code === value)
}

const ACCENTS: Readonly<Record<string, string>> = {
  a: 'å',
  b: 'ƀ',
  c: 'ç',
  d: 'ð',
  e: 'é',
  f: 'ƒ',
  g: 'ĝ',
  h: 'ĥ',
  i: 'î',
  j: 'ĵ',
  k: 'ķ',
  l: 'ļ',
  m: 'ṁ',
  n: 'ñ',
  o: 'ø',
  p: 'þ',
  q: 'ǫ',
  r: 'ŕ',
  s: 'š',
  t: 'ţ',
  u: 'û',
  v: 'ṽ',
  w: 'ŵ',
  x: 'ẋ',
  y: 'ý',
  z: 'ž',
  A: 'Å',
  B: 'Ɓ',
  C: 'Ç',
  D: 'Ð',
  E: 'É',
  F: 'Ƒ',
  G: 'Ĝ',
  H: 'Ĥ',
  I: 'Î',
  J: 'Ĵ',
  K: 'Ķ',
  L: 'Ļ',
  M: 'Ṁ',
  N: 'Ñ',
  O: 'Ø',
  P: 'Þ',
  Q: 'Ǫ',
  R: 'Ŕ',
  S: 'Š',
  T: 'Ţ',
  U: 'Û',
  V: 'Ṽ',
  W: 'Ŵ',
  X: 'Ẋ',
  Y: 'Ý',
  Z: 'Ž'
}

const PLACEHOLDER = /(\{[#/]?\w+\})/
const EXPANSION = 1.35

function accent(text: string): string {
  return text
    .split(PLACEHOLDER)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/[A-Za-z]/g, (c) => ACCENTS[c] ?? c)))
    .join('')
}

/** `[accented text ····]`, at least 35% longer than `text`, brackets included. */
function elongate(text: string): string {
  const body = accent(text)
  const wanted = Math.ceil(text.length * EXPANSION)
  const pad = Math.max(0, wanted - body.length - 2)
  return pad === 0 ? `[${body}]` : `[${body} ${'·'.repeat(pad - 1)}]`
}

function mapStrings(tree: unknown, fn: (s: string) => string): unknown {
  if (typeof tree === 'string') return fn(tree)
  if (typeof tree !== 'object' || tree === null) return tree
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(tree)) out[name] = mapStrings(value, fn)
  return out
}

/**
 * The catalog for a pseudo-locale, made from English: `en-XA` is bracketed, accented and padded;
 * `ar-XB` is English itself, since only its direction differs. Pure, so the output never changes.
 */
export function pseudoCatalog(source: Catalog, code: PseudoCode): Catalog {
  if (code === 'ar-XB') return source
  return mapStrings(source, elongate) as Catalog
}
