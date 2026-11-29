import { LOCALES, isLocaleCode, type LocaleCode } from './locales'

const TRADITIONAL_REGIONS = new Set(['tw', 'hk', 'mo'])

function subtags(tag: string): string[] {
  return tag
    .trim()
    .replace(/_/g, '-')
    .toLowerCase()
    .split('-')
    .filter((s) => s !== '')
}

function resolveTag(tag: string): LocaleCode | null {
  const [base, ...rest] = subtags(tag)
  if (!base || !/^[a-z]{2,3}$/.test(base)) return null

  if (base === 'zh') {
    if (rest.includes('hant')) return 'zh-TW'
    if (rest.includes('hans')) return 'zh-CN'
    return rest.some((s) => TRADITIONAL_REGIONS.has(s)) ? 'zh-TW' : 'zh-CN'
  }
  if (base === 'pt') return 'pt-BR'

  const exact = LOCALES.find((l) => l.code.toLowerCase() === base)
  return exact ? exact.code : null
}

export function resolveSystemLocale(preferred: readonly string[]): LocaleCode {
  for (const tag of preferred) {
    const hit = resolveTag(tag)
    if (hit) return hit
  }
  return 'en'
}

function canonical(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag.trim().replace(/_/g, '-'))[0] ?? null
  } catch {
    return null
  }
}

export function formattingLocale(ui: LocaleCode, preferred: readonly string[]): string {
  // Chinese and Portuguese have several regional variants Raven doesn't distinguish.
  if (!isLocaleCode(ui) || ui.startsWith('zh') || ui.startsWith('pt')) return ui
  for (const tag of preferred) {
    const [base] = subtags(tag)
    if (base !== ui) continue
    const normal = canonical(tag)
    if (normal) return normal
  }
  return ui
}
