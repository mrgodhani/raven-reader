import { describe, expect, it } from 'vitest'
import {
  dedupeAttributes,
  dropDoctype,
  dropForbiddenChars,
  mapWindows1252,
  salvageXml,
  trimToRoot
} from './feedrepair'

const parse = (xml: string): Document | null => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  return doc.getElementsByTagName('parsererror').length ? null : doc
}

const BODY = '<rss version="2.0"><channel><title>T</title></channel></rss>'

describe('trimToRoot', () => {
  it('drops a PHP warning, HTML or blank lines before the XML declaration', () => {
    const php =
      '<br />\n<b>Warning</b>:  Undefined index: id in <b>/var/www/rss.php</b> on line <b>12</b><br />\n'
    expect(trimToRoot(`${php}<?xml version="1.0"?>\n${BODY}`)).toBe(BODY)
    expect(trimToRoot(`<html><body>Error</body></html><?xml version="1.0"?>${BODY}`)).toBe(BODY)
    expect(trimToRoot(`\n\n  \n<?xml version="1.0"?>${BODY}`)).toBe(BODY)
  })

  it('drops text before a root that has no XML declaration', () => {
    expect(trimToRoot(`Notice: something went wrong\n${BODY}`)).toBe(BODY)
  })

  it('drops a second XML declaration that is not at the start', () => {
    expect(trimToRoot(`<?xml version="1.0"?>\n<?xml version="1.0" encoding="UTF-8"?>${BODY}`)).toBe(
      BODY
    )
  })

  it('drops text, an injected script, or comments and a script after the closing root tag', () => {
    expect(trimToRoot(`${BODY}\ntrailing text`)).toBe(BODY)
    expect(trimToRoot(`${BODY}<script>alert(1)</script>`)).toBe(BODY)
    expect(trimToRoot(`${BODY}\n<!-- cached in 0.1s -->\n<script src="/x.js"></script>`)).toBe(BODY)
  })

  it('drops a UTF-8 byte-order mark decoded as Latin-1', () => {
    expect(trimToRoot(`ï»¿<?xml version="1.0"?>${BODY}`)).toBe(BODY)
    expect(trimToRoot(`ï»¿${BODY}`)).toBe(BODY)
  })

  it('finds Atom and RDF roots, and a closing tag hidden in CDATA or a comment is not the end', () => {
    const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title></feed>'
    expect(trimToRoot(`junk${atom}junk`)).toBe(atom)
    const rdf =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><channel/></rdf:RDF>'
    expect(trimToRoot(`junk${rdf}<p>junk</p>`)).toBe(rdf)
    const hidden =
      '<rss><channel><description><![CDATA[</rss>]]></description><!-- </rss> --></channel></rss>'
    expect(trimToRoot(`${hidden}junk`)).toBe(hidden)
    expect(trimToRoot('junk<rss version="2.0"/>junk')).toBe('<rss version="2.0"/>')
  })

  it('keeps a DOCTYPE with an internal subset, and leaves a cut-off document’s end alone', () => {
    const subset = '<!DOCTYPE rss [<!ENTITY me "Ada">]>'
    expect(trimToRoot(`junk<?xml version="1.0"?>${subset}<rss>&me;</rss>junk`)).toBe(
      `${subset}<rss>&me;</rss>`
    )
    expect(trimToRoot('junk<rss><channel><item><title>cut')).toBe('<rss><channel><item><title>cut')
  })

  it('returns null when there is no feed root', () => {
    expect(trimToRoot('<html><body><p>hi</p></body></html>')).toBeNull()
    expect(trimToRoot('<rssfeed/><feedback/>')).toBeNull()
    expect(trimToRoot('plain text')).toBeNull()
    expect(trimToRoot('<!-- <rss> --><html/>')).toBeNull()
  })
})

describe('dropDoctype', () => {
  // Chromium drops every HTML entity silently when a feed has an external DOCTYPE, with no parse
  // error, so the entity repair never runs. jsdom doesn't, so this is tested on the string.
  const NETSCAPE =
    '<!DOCTYPE rss PUBLIC "-//Netscape Communications//DTD RSS 0.91//EN" "http://my.netscape.com/publish/formats/rss-0.91.dtd">'

  it('drops a DOCTYPE without an internal subset from the prolog', () => {
    expect(dropDoctype(`<?xml version="1.0" encoding="ISO-8859-1"?>\n${NETSCAPE}\n<rss/>`)).toBe(
      '<?xml version="1.0" encoding="ISO-8859-1"?>\n\n<rss/>'
    )
    expect(dropDoctype(`${NETSCAPE}<rss/>`)).toBe('<rss/>')
    expect(dropDoctype('<!-- hi --><!doctype rss SYSTEM "rss.dtd"><rss/>')).toBe(
      '<!-- hi --><rss/>'
    )
    expect(dropDoctype('<!DOCTYPE html><html/>')).toBe('<html/>')
  })

  it('leaves a DOCTYPE with an internal subset alone', () => {
    const subset =
      '<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY eacute "&#233;">]><rss>&eacute;</rss>'
    expect(dropDoctype(subset)).toBe(subset)
    const both = '<!DOCTYPE rss PUBLIC "x" "y" [<!ENTITY a "b">]><rss/>'
    expect(dropDoctype(both)).toBe(both)
  })

  it('leaves DOCTYPE text after the root alone, and a document without one unchanged', () => {
    const inside = '<rss><item><description><![CDATA[<!DOCTYPE html>]]></description></item></rss>'
    expect(dropDoctype(inside)).toBe(inside)
    expect(dropDoctype(BODY)).toBe(BODY)
  })
})

describe('dropForbiddenChars', () => {
  it('drops references to characters XML forbids', () => {
    expect(
      dropForbiddenChars(
        '<t>a&#0;b&#x0;c&#xD800;d&#xdfff;e&#55296;f&#x110000;g&#99999999999;h&#1;i&#x1F;j&#8;k&#xFFFE;l&#65535;m</t>'
      )
    ).toBe('<t>abcdefghijklm</t>')
  })

  it('keeps references to allowed characters', () => {
    const ok = '<t>&#9;&#10;&#13;&#x41;&#xD7FF;&#xE000;&#xFFFD;&#x10000;&#x10FFFF;&amp;&#233;</t>'
    expect(dropForbiddenChars(ok)).toBe(ok)
  })

  it('drops raw U+FFFE and U+FFFF everywhere, CDATA included, and leaves CDATA text alone', () => {
    expect(dropForbiddenChars('<t>a￾b￿c<![CDATA[d￾e&#0;]]></t>')).toBe(
      '<t>abc<![CDATA[de&#0;]]></t>'
    )
  })
})

describe('mapWindows1252', () => {
  it('maps &#128;–&#159; to their Windows-1252 characters', () => {
    expect(mapWindows1252('It&#146;s &#147;new&#148; &#150; &#151; &#128;5')).toBe(
      'It’s “new” – — €5'
    )
    expect(mapWindows1252('&#x92;&#X93;&#0146;&#130;&#159;')).toBe('’“’‚Ÿ')
  })

  it('drops the five codes Windows-1252 leaves undefined', () => {
    expect(mapWindows1252('a&#129;b&#141;c&#143;d&#144;e&#157;f')).toBe('abcdef')
  })

  it('leaves other references and CDATA alone', () => {
    const other = '&#127;&#160;&#8217;&amp;#146;<![CDATA[&#146;]]>'
    expect(mapWindows1252(other)).toBe(other)
  })
})

describe('dedupeAttributes', () => {
  it('keeps the first of a duplicated attribute', () => {
    expect(dedupeAttributes('<rss version="2.0" version="0.91"><channel/></rss>')).toBe(
      '<rss version="2.0"><channel/></rss>'
    )
    expect(dedupeAttributes(`<enclosure url="a" type='x' url="b" url='c'/>`)).toBe(
      `<enclosure url="a" type='x'/>`
    )
  })

  it('keeps the first of a repeated xmlns:* declaration', () => {
    expect(
      dedupeAttributes(
        '<rss xmlns:media="http://a.example/" xmlns:dc="d" xmlns:media="http://b.example/">'
      )
    ).toBe('<rss xmlns:media="http://a.example/" xmlns:dc="d">')
  })

  it('leaves CDATA, comments and documents without duplicates unchanged', () => {
    const same = '<rss a="1" b="1"><![CDATA[<x a="1" a="2">]]><!-- <y a="1" a="2"> --></rss>'
    expect(dedupeAttributes(same)).toBe(same)
  })
})

describe('salvageXml', () => {
  const head = '<rss version="2.0"><channel><title>T</title>'
  const item = (t: string): string => `<item><title>${t}</title></item>`
  const titles = (doc: Document | null): string[] | undefined =>
    doc ? Array.from(doc.getElementsByTagName('title'), (t) => t.textContent ?? '') : undefined

  it('keeps the complete items of a cut-off feed and closes the channel and root', () => {
    expect(titles(salvageXml(`${head}${item('a')}${item('b')}<item><title>c`, parse))).toEqual([
      'T',
      'a',
      'b'
    ])
  })

  it('ignores an item tag inside CDATA, even an unterminated one', () => {
    const doc = salvageXml(
      `${head}${item('a')}<item><description><![CDATA[<item><title>x</title></item>`,
      parse
    )
    expect(titles(doc)).toEqual(['T', 'a'])
  })

  it('drops an item that is broken inside, and one that never closes', () => {
    expect(
      titles(
        salvageXml(
          `${head}${item('a')}<item><title>b</bad></item><item><title>c${item('d')}</channel></rss>`,
          parse
        )
      )
    ).toEqual(['T', 'a', 'd'])
  })

  it('falls back to the bare root and channel when the head is broken', () => {
    expect(
      titles(
        salvageXml('<rss><channel><title>T</oops><description>x</description>' + item('a'), parse)
      )
    ).toEqual(['a'])
  })

  it('reads Atom entries and RSS 1.0 items beside a closed channel', () => {
    expect(
      titles(
        salvageXml(
          '<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>e</title></entry><entry><ti',
          parse
        )
      )
    ).toEqual(['A', 'e'])
    const rdf = salvageXml(
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><channel><title>R</title></channel><item><title>i</title></item><item>',
      parse
    )
    expect(titles(rdf)).toEqual(['R', 'i'])
    expect(rdf?.documentElement.localName).toBe('RDF')
  })

  it('returns null with no complete item or no feed root', () => {
    expect(salvageXml(`${head}<item><title>a`, parse)).toBeNull()
    expect(salvageXml(head, parse)).toBeNull()
    expect(salvageXml('<html><body><item><title>a</title></item>', parse)).toBeNull()
    expect(salvageXml('', parse)).toBeNull()
  })
})
