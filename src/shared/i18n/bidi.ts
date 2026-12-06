const FSI = '\u2068'
const PDI = '\u2069'
const CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g
const RTL_OR_CONTROL =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\u202A-\u202E\u2066-\u2069]/u

/**
 * Isolates a value inside a sentence, but only when that can matter: in a right-to-left
 * sentence, or when the value itself has right-to-left script or bidi controls. Plain
 * left-to-right text stays free of invisible marks. Controls are stripped first, so a
 * stray PDI in a feed name can't end the isolate early.
 */
export function isolate(text: string, dir: 'ltr' | 'rtl'): string {
  const clean = text.replace(CONTROLS, '')
  return dir === 'rtl' || RTL_OR_CONTROL.test(text) ? FSI + clean + PDI : clean
}
