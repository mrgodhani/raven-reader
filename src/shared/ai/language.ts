// The output-language line shared by the AI prompts: either the caller's own "follow the article"
// sentence, or a fixed sentence naming one of the app's interface languages.
import { LOCALES, type LocaleCode } from '../i18n/locales'

/** `article` follows the language of the text; a locale code names the language to write in. */
export type AiOutputLanguage = 'article' | LocaleCode

/** The prompt line for `language`; `articleLine` for `article` or a code that isn't a known locale. */
export function languageLine(language: AiOutputLanguage, articleLine: string): string {
  if (language === 'article') return articleLine
  const locale = LOCALES.find((l) => l.code === language)
  return locale ? `Write in ${locale.endonym} (language tag ${locale.nameTag}).` : articleLine
}
