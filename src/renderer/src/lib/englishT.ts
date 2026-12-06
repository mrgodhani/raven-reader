import en from '@shared/i18n/catalogs/en.json'
import { createTranslator, type Translate } from '@shared/i18n/translate'

/** English, for pure modules whose callers may pass no translator (existing callers and tests). */
export const englishT: Translate = createTranslator({ locale: 'en', catalog: en, fallback: en })
