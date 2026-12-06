// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import en from '../shared/i18n/catalogs/en.json'
import { pseudoCatalog } from '../shared/i18n/pseudo'
import { createTranslator } from '../shared/i18n/translate'
import { openOpmlOptions, saveOpmlOptions, startupErrorMessage } from './dialogOptions'
import { translatorFor } from './i18n'

const english = createTranslator({ locale: 'en', catalog: en, fallback: en })
const pseudo = createTranslator({ locale: 'en', catalog: pseudoCatalog(en, 'en-XA'), fallback: en })

describe('openOpmlOptions', () => {
  it('keeps today’s English dialog and the same file filters', () => {
    expect(openOpmlOptions(english)).toEqual({
      title: 'Import OPML',
      properties: ['openFile'],
      filters: [
        { name: 'OPML', extensions: ['opml', 'xml'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
  })

  it('takes the title and the catch-all filter name from the language it is given', () => {
    const options = openOpmlOptions(pseudo)
    expect(options.title).toMatch(/^\[/)
    expect(options.filters?.[1].name).toMatch(/^\[/)
    expect(options.filters?.[0].name).toBe('OPML')
    expect(options.filters?.[0].extensions).toEqual(['opml', 'xml'])
  })

  it('reads the language at the time of the call, not when it was first built', () => {
    expect(openOpmlOptions(translatorFor('de')).title).toBe('OPML importieren')
    expect(openOpmlOptions(translatorFor('ja')).title).toBe('OPMLをインポート')
  })
})

describe('saveOpmlOptions', () => {
  const downloads = '/home/me/Downloads'

  it('keeps today’s English dialog and file name', () => {
    const options = saveOpmlOptions(
      english,
      downloads,
      'Raven Reader subscriptions 2026-11-30.opml'
    )
    expect(options).toEqual({
      title: 'Export OPML',
      defaultPath: join(downloads, 'Raven Reader subscriptions 2026-11-30.opml'),
      filters: [{ name: 'OPML', extensions: ['opml'] }]
    })
  })

  it('names the file from the catalog, in the current language, when none is suggested', () => {
    const de = saveOpmlOptions(translatorFor('de'), downloads, undefined, '2026-11-30')
    expect(de.defaultPath).toBe(join(downloads, 'Raven Reader Abonnements 2026-11-30.opml'))
    const en = saveOpmlOptions(english, downloads, '   ', '2026-11-30')
    expect(en.defaultPath).toBe(join(downloads, 'Raven Reader subscriptions 2026-11-30.opml'))
  })

  it('translates the title', () => {
    expect(saveOpmlOptions(pseudo, downloads, 'a.opml').title).toMatch(/^\[/)
  })

  it('still makes the name safe: path separators and other illegal characters become dashes', () => {
    const options = saveOpmlOptions(english, downloads, 'a/b\\c:d*e?f"g<h>i|j.opml')
    expect(options.defaultPath).toBe(join(downloads, 'a-b-c-d-e-f-g-h-i-j.opml'))
  })

  it('removes bidi isolation characters a translated name can carry, and bounds the length', () => {
    const wrapped = `Raven ${String.fromCharCode(0x2068)}٢٠٢٦${String.fromCharCode(0x2069)}.opml`
    expect(saveOpmlOptions(english, downloads, wrapped).defaultPath).toBe(
      join(downloads, 'Raven ٢٠٢٦.opml')
    )
    const long = saveOpmlOptions(english, downloads, 'x'.repeat(500) + '.opml').defaultPath ?? ''
    expect(long.length).toBeLessThanOrEqual(downloads.length + 1 + 120)
  })
})

describe('startupErrorMessage', () => {
  it('is today’s English message in English', () => {
    expect(startupErrorMessage(english)).toEqual({
      title: 'Raven Reader can’t start',
      content: 'Its library couldn’t be set up. Reinstalling the app may fix this.'
    })
  })

  it('uses the language read at startup', () => {
    const message = startupErrorMessage(translatorFor('fr'))
    expect(message.title).toBe('Raven Reader ne peut pas démarrer')
    expect(message.content).not.toContain('Reinstalling')
  })
})
