export interface LocaleInfo {
  readonly code: string
  readonly endonym: string
  readonly nameTag: string
  readonly dir: 'ltr' | 'rtl'
  readonly script: 'latin' | 'cyrillic' | 'arabic' | 'cjk'
}

export const LOCALES = [
  { code: 'ca', endonym: 'Català', nameTag: 'ca', dir: 'ltr', script: 'latin' },
  { code: 'de', endonym: 'Deutsch', nameTag: 'de', dir: 'ltr', script: 'latin' },
  { code: 'en', endonym: 'English', nameTag: 'en', dir: 'ltr', script: 'latin' },
  { code: 'es', endonym: 'Español', nameTag: 'es', dir: 'ltr', script: 'latin' },
  { code: 'fr', endonym: 'Français', nameTag: 'fr', dir: 'ltr', script: 'latin' },
  { code: 'it', endonym: 'Italiano', nameTag: 'it', dir: 'ltr', script: 'latin' },
  { code: 'nl', endonym: 'Nederlands', nameTag: 'nl', dir: 'ltr', script: 'latin' },
  { code: 'pl', endonym: 'Polski', nameTag: 'pl', dir: 'ltr', script: 'latin' },
  { code: 'pt-BR', endonym: 'Português (Brasil)', nameTag: 'pt-BR', dir: 'ltr', script: 'latin' },
  { code: 'tr', endonym: 'Türkçe', nameTag: 'tr', dir: 'ltr', script: 'latin' },
  { code: 'ru', endonym: 'Русский', nameTag: 'ru', dir: 'ltr', script: 'cyrillic' },
  { code: 'ar', endonym: 'العربية', nameTag: 'ar', dir: 'rtl', script: 'arabic' },
  { code: 'ja', endonym: '日本語', nameTag: 'ja', dir: 'ltr', script: 'cjk' },
  { code: 'zh-CN', endonym: '简体中文', nameTag: 'zh-Hans', dir: 'ltr', script: 'cjk' },
  { code: 'zh-TW', endonym: '繁體中文', nameTag: 'zh-Hant', dir: 'ltr', script: 'cjk' }
] as const satisfies readonly LocaleInfo[]

export type LocaleCode = (typeof LOCALES)[number]['code']

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === 'string' && LOCALES.some((l) => l.code === value)
}

export function localeInfo(code: LocaleCode): (typeof LOCALES)[number] {
  return LOCALES.find((l) => l.code === code) as (typeof LOCALES)[number]
}
