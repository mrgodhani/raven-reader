import type { LocaleCode } from '../locales'
import type { Catalog } from '../translate'
import ar from './ar.json'
import ca from './ca.json'
import de from './de.json'
import en from './en.json'
import es from './es.json'
import fr from './fr.json'
import it from './it.json'
import ja from './ja.json'
import nl from './nl.json'
import pl from './pl.json'
import ptBR from './pt-BR.json'
import ru from './ru.json'
import tr from './tr.json'
import zhCN from './zh-CN.json'
import zhTW from './zh-TW.json'

/**
 * Every catalog, loaded up front, for the main process: the menu bar and the startup error box
 * need a translator before any window exists and can't wait on a dynamic import. The renderer
 * must not import this file (a lint rule enforces it): it loads one language at a time through
 * `catalogs/index.ts` so the other fourteen stay out of its bundle.
 */
export const bundledCatalogs: Record<LocaleCode, Catalog> = {
  ar,
  ca,
  de,
  en,
  es,
  fr,
  it,
  ja,
  nl,
  pl,
  'pt-BR': ptBR,
  ru,
  tr,
  'zh-CN': zhCN,
  'zh-TW': zhTW
}
