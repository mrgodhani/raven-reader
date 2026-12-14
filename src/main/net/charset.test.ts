// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { charsetOf, chooseCharset } from './charset'

/** ASCII text and raw byte values, joined into one buffer. */
function bytesOf(...parts: (string | number[])[]): Uint8Array {
  const out: number[] = []
  for (const part of parts) {
    if (typeof part === 'string') for (const char of part) out.push(char.charCodeAt(0))
    else out.push(...part)
  }
  return Uint8Array.from(out)
}

const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)]

/** A string as UTF-16 code units, with its BOM. */
function utf16(text: string, order: 'le' | 'be'): number[] {
  const out = order === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    const pair = [unit & 0xff, unit >> 8]
    out.push(...(order === 'le' ? pair : pair.reverse()))
  }
  return out
}

const BOM8 = [0xef, 0xbb, 0xbf]
const prolog = (encoding: string): string => `<?xml version="1.0" encoding="${encoding}"?><rss>`
// é ü “ ” € in windows-1252 (and so in ISO-8859-1 as browsers read it).
const LATIN = [0xe9, 0xfc, 0x93, 0x94, 0x80]

interface Case {
  name: string
  bytes: Uint8Array
  contentType?: string
  expect?: 'feed' | 'page'
  label: string
}

const cases: Case[] = [
  { name: 'no label, ASCII', bytes: bytesOf('<rss/>'), label: 'utf-8' },
  { name: 'no label, UTF-8 text', bytes: bytesOf('<rss>', utf8('café 日本語')), label: 'utf-8' },
  // BOMs
  { name: 'a UTF-8 BOM', bytes: bytesOf(BOM8, '<rss>', utf8('é')), label: 'utf-8' },
  { name: 'a UTF-16LE BOM', bytes: bytesOf(utf16('<rss/>', 'le')), label: 'utf-16le' },
  { name: 'a UTF-16BE BOM', bytes: bytesOf(utf16('<rss/>', 'be')), label: 'utf-16be' },
  {
    name: 'a UTF-8 BOM beats a windows-1252 header',
    bytes: bytesOf(BOM8, '<rss>', utf8('é')),
    contentType: 'application/rss+xml; charset=windows-1252',
    label: 'utf-8'
  },
  {
    name: 'a UTF-16LE BOM beats a UTF-8 header and prolog',
    bytes: bytesOf(utf16('<?xml version="1.0" encoding="utf-8"?><rss/>', 'le')),
    contentType: 'text/xml; charset=utf-8',
    label: 'utf-16le'
  },
  // The header
  {
    name: 'a header label',
    bytes: bytesOf('<rss>', LATIN),
    contentType: 'application/rss+xml; charset=windows-1252',
    label: 'windows-1252'
  },
  {
    name: 'a header label with spaces around =',
    bytes: bytesOf('<rss>', LATIN),
    contentType: 'text/xml; charset = ISO-8859-1',
    label: 'windows-1252'
  },
  {
    name: 'a header beats the prolog',
    bytes: bytesOf(prolog('koi8-r'), LATIN),
    contentType: 'text/xml; charset="windows-1252"',
    label: 'windows-1252'
  },
  // The prolog
  {
    name: 'a prolog label, no header',
    bytes: bytesOf(prolog('windows-1252'), LATIN),
    contentType: 'application/rss+xml',
    label: 'windows-1252'
  },
  {
    name: 'a prolog label in single quotes',
    bytes: bytesOf(`<?xml version='1.0' encoding='Shift_JIS'?><rss>`, [0x93, 0xfa]),
    label: 'shift_jis'
  },
  {
    name: 'a prolog after leading whitespace',
    bytes: bytesOf(`\n  ${prolog('KOI8-R')}`, [0xf0, 0xd2]),
    label: 'koi8-r'
  },
  {
    name: 'a prolog for an XML page',
    bytes: bytesOf(prolog('windows-1251'), [0xcf, 0xf0]),
    expect: 'page',
    label: 'windows-1251'
  },
  {
    name: 'no prolog look when the bytes do not start like XML',
    bytes: bytesOf('<p>encoding="windows-1252"</p>', [0xe9]),
    expect: 'page',
    label: 'utf-8'
  },
  // <meta charset>
  {
    name: 'a meta charset on a page',
    bytes: bytesOf('<html><head><meta charset="windows-1252"></head><p>', [0xe9]),
    expect: 'page',
    label: 'windows-1252'
  },
  {
    name: 'a meta charset on an HTML homepage fetched as a feed',
    bytes: bytesOf('<!doctype html><html><head><meta charset=windows-1252></head>', [0xe9]),
    label: 'windows-1252'
  },
  {
    name: 'an http-equiv charset',
    bytes: bytesOf(
      '<meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS">',
      [0x93, 0xfa]
    ),
    label: 'shift_jis'
  },
  {
    name: 'no meta look in a feed whose bytes are XML',
    bytes: bytesOf('<?xml version="1.0"?><meta charset="windows-1252">', [0xe9]),
    label: 'utf-8'
  },
  {
    name: 'no meta look in a feed without a prolog',
    bytes: bytesOf('<rss version="2.0"><meta charset="windows-1252">', [0xe9]),
    label: 'utf-8'
  },
  {
    name: 'the prolog beats a meta on an XHTML page',
    bytes: bytesOf(prolog('windows-1251'), '<meta charset="windows-1252">', [0xcf]),
    expect: 'page',
    label: 'windows-1251'
  },
  // Guard: valid UTF-8 beats a legacy label
  {
    name: 'mislabelled UTF-8 under an ISO-8859-1 header',
    bytes: bytesOf('<rss>', utf8('café 日本語')),
    contentType: 'text/xml; charset=ISO-8859-1',
    label: 'utf-8'
  },
  {
    name: 'mislabelled UTF-8 under a windows-1252 prolog',
    bytes: bytesOf(prolog('windows-1252'), utf8('café “quoted”')),
    label: 'utf-8'
  },
  {
    name: 'mislabelled UTF-8 under a Shift_JIS meta',
    bytes: bytesOf('<meta charset="Shift_JIS"><p>', utf8('日本語')),
    expect: 'page',
    label: 'utf-8'
  },
  {
    name: 'mislabelled UTF-8 cut mid-character by the size cap',
    bytes: bytesOf('<rss>', utf8('café'), [0xe6, 0x97]),
    contentType: 'text/xml; charset=windows-1252',
    label: 'utf-8'
  },
  {
    name: 'a lone legacy byte at the end is not taken for a cut UTF-8 character',
    bytes: bytesOf('<rss>caf', [0xe9]),
    contentType: 'text/xml; charset=windows-1252',
    label: 'windows-1252'
  },
  {
    name: 'a legacy label on pure ASCII is kept',
    bytes: bytesOf('<rss/>'),
    contentType: 'text/xml; charset=windows-1252',
    label: 'windows-1252'
  },
  // Guard: UTF-16/32 without a BOM
  {
    name: 'a UTF-16 header with no BOM',
    bytes: bytesOf('<rss>', utf8('café')),
    contentType: 'text/xml; charset=utf-16',
    label: 'utf-8'
  },
  {
    name: 'a UTF-16 prolog with no BOM falls through to the next source',
    bytes: bytesOf('<?xml version="1.0" encoding="UTF-16"?><html><meta charset="koi8-r">', [0xf0]),
    expect: 'page',
    label: 'koi8-r'
  },
  {
    name: 'a UTF-32 header with no BOM',
    bytes: bytesOf(prolog('windows-1252'), LATIN),
    contentType: 'text/xml; charset=utf-32',
    label: 'windows-1252'
  },
  // Guard: unknown or unusable labels fall through
  {
    name: 'a bogus header falls through to the prolog',
    bytes: bytesOf(prolog('windows-1252'), LATIN),
    contentType: 'text/xml; charset=bogus-thing',
    label: 'windows-1252'
  },
  {
    name: 'a bogus prolog falls through to UTF-8',
    bytes: bytesOf(prolog('nonsense'), utf8('é')),
    label: 'utf-8'
  },
  {
    name: 'a label for the replacement encoding falls through',
    bytes: bytesOf(prolog('koi8-r'), [0xf0]),
    contentType: 'text/xml; charset=iso-2022-kr',
    label: 'koi8-r'
  },
  {
    name: 'a bogus meta falls through to UTF-8',
    bytes: bytesOf('<meta charset="nonsense"><p>', utf8('é')),
    expect: 'page',
    label: 'utf-8'
  }
]

describe('chooseCharset', () => {
  it.each(cases)('$name', ({ bytes, contentType = '', expect: kind = 'feed', label }) => {
    expect(chooseCharset({ bytes, contentType, expect: kind })).toBe(label)
  })

  it('returns a label TextDecoder accepts for every case', () => {
    for (const { bytes, contentType = '', expect: kind = 'feed' } of cases) {
      const label = chooseCharset({ bytes, contentType, expect: kind })
      expect(() => new TextDecoder(label)).not.toThrow()
    }
  })
})

describe('charsetOf', () => {
  it.each([
    ['text/xml; charset=ISO-8859-1', 'ISO-8859-1'],
    ['text/xml; charset = ISO-8859-1', 'ISO-8859-1'],
    ['text/xml;charset="windows-1252"', 'windows-1252'],
    ["text/xml; charset='KOI8-R'", 'KOI8-R'],
    ['text/xml; CHARSET=Shift_JIS; foo=bar', 'Shift_JIS'],
    ['text/html; charset= " utf-8 "', 'utf-8']
  ])('reads %s', (contentType, label) => {
    expect(charsetOf(contentType)).toBe(label)
  })

  it.each(['', 'text/xml', 'text/xml; xcharset=koi8-r', 'text/xml; charset='])(
    'finds no label in %j',
    (contentType) => {
      expect(charsetOf(contentType)).toBeNull()
    }
  )
})
