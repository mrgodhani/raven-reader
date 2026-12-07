// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MIN_SUMMARY_TEXT, articleText, summaryOffer } from './articleText'

const FIXTURES = import.meta.glob<string>('./__fixtures__/article/*.{html,txt}', {
  query: '?raw',
  eager: true,
  import: 'default'
})
function fixture(file: string): string {
  const text = FIXTURES[`./__fixtures__/article/${file}`]
  if (text === undefined) throw new Error(`missing fixture ${file}`)
  return text
}

describe('articleText: blocks and inline elements', () => {
  it('gives an empty string for empty, blank or tag-only input', () => {
    expect(articleText('')).toBe('')
    expect(articleText('   \n\t ')).toBe('')
    expect(articleText('<div><p></p><span> </span><br></div>')).toBe('')
  })

  it('leaves plain text alone', () => {
    expect(articleText('Hello, world.')).toBe('Hello, world.')
  })

  it('separates paragraphs with one blank line', () => {
    expect(articleText('<p>One</p><p>Two</p><p>Three</p>')).toBe('One\n\nTwo\n\nThree')
  })

  it('separates a heading from its text', () => {
    expect(articleText('<h2>Title</h2><p>Body</p>')).toBe('Title\n\nBody')
  })

  it.each([
    'p',
    'div',
    'section',
    'article',
    'header',
    'footer',
    'main',
    'aside',
    'nav',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'blockquote',
    'pre',
    'figure',
    'details',
    'address',
    'table',
    'ul',
    'ol',
    'dl',
    'form',
    'fieldset'
  ])('puts a blank line around <%s>', (tag) => {
    expect(articleText(`<${tag}>a</${tag}><${tag}>b</${tag}>`)).toBe('a\n\nb')
    expect(articleText(`x<${tag}>a</${tag}>y`)).toBe('x\n\na\n\ny')
  })

  it.each(['li', 'dt', 'dd', 'tr', 'figcaption', 'summary', 'caption', 'thead', 'tbody'])(
    'puts a line break around <%s>',
    (tag) => {
      expect(articleText(`<${tag}>a</${tag}><${tag}>b</${tag}>`)).toBe('a\nb')
    }
  )

  it('keeps a list compact, one item a line, set apart from the text around it', () => {
    expect(
      articleText('<p>Intro</p>\n<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>\n<p>After</p>')
    ).toBe('Intro\n\nOne\nTwo\n\nAfter')
  })

  it('turns <br> into a line break, and two in a row into a paragraph break', () => {
    expect(articleText('a<br>b')).toBe('a\nb')
    expect(articleText('a<br/>b')).toBe('a\nb')
    expect(articleText('a<BR />b')).toBe('a\nb')
    expect(articleText('a</br>b')).toBe('a\nb')
    expect(articleText('a <br> b')).toBe('a\nb')
    expect(articleText('a<br><br>b')).toBe('a\n\nb')
    expect(articleText('a<br>\n  <br />b')).toBe('a\n\nb')
    expect(articleText('a<br><br><br><br>b')).toBe('a\n\nb')
  })

  it('puts table rows on lines and cells apart on the same line', () => {
    const html = '<table><tr><th>Name</th><th>Age</th></tr><tr><td>Ann</td><td>30</td></tr></table>'
    expect(articleText(html)).toBe('Name Age\nAnn 30')
  })

  it('turns <hr> into a paragraph break', () => {
    expect(articleText('a<hr>b')).toBe('a\n\nb')
  })

  it.each([
    'a',
    'span',
    'em',
    'strong',
    'b',
    'i',
    'u',
    's',
    'code',
    'sub',
    'sup',
    'abbr',
    'mark',
    'small',
    'kbd',
    'cite',
    'time',
    'del',
    'ins',
    'font',
    'q'
  ])('never splits a word at <%s>', (tag) => {
    expect(articleText(`wo<${tag} class="x">r</${tag}>d`)).toBe('word')
  })

  it('joins inline runs as written', () => {
    expect(
      articleText('un<em>believ</em><strong>able</strong> <a href="/x">link</a>s, <i>truly</i>.')
    ).toBe('unbelievable links, truly.')
  })

  it('collapses runs of whitespace to one space and trims lines', () => {
    expect(articleText('<p>  lots \n\t of \r\n  space  </p>')).toBe('lots of space')
    expect(articleText('<p>a </p> \n <p> b</p>')).toBe('a\n\nb')
    expect(articleText('  first  <div>  second  </div>  third  ')).toBe('first\n\nsecond\n\nthird')
  })

  it('never leaves more than one blank line in a row', () => {
    expect(
      articleText('<p>a</p><div><div><p></p><p> </p></div></div><section></section><p>b</p>')
    ).toBe('a\n\nb')
    expect(articleText('<p>x</p><pre>one\n\n\n\ntwo</pre>')).toBe('x\n\none\n\ntwo')
  })
})

describe('articleText: dropped elements', () => {
  it.each(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object'])(
    'drops <%s> with everything in it',
    (tag) => {
      const out = articleText(
        `<p>before</p><${tag} id="x">secret <b>words</b></${tag}><p>after</p>`
      )
      expect(out).toBe('before\n\nafter')
    }
  )

  it('drops a script whose code holds markup, comparisons and comment openers', () => {
    const html =
      '<p>a</p><script>if (x < 1 && y > 2) { document.write("<p>secret</p></div><!--") }</script><p>b</p>'
    expect(articleText(html)).toBe('a\n\nb')
  })

  it('drops a style whose rules hold child selectors', () => {
    expect(articleText('<style>body > p { content: "<b>secret</b>" }</style>ok')).toBe('ok')
  })

  it('recognises upper- and mixed-case tags', () => {
    expect(articleText('<SCRIPT>secret</SCRIPT>ok')).toBe('ok')
    expect(articleText('<ScRiPt type="module">secret</sCrIpT>ok')).toBe('ok')
    expect(articleText('<STYLE>secret</Style>ok')).toBe('ok')
    expect(articleText('<SVG><TEXT>secret</TEXT></SVG>ok')).toBe('ok')
    expect(articleText('<P>One</P><P>Two</P>')).toBe('One\n\nTwo')
  })

  it('accepts whitespace and junk before the > of a closing tag', () => {
    expect(articleText('<script>secret</script >ok')).toBe('ok')
    expect(articleText('<script>secret</SCRIPT\t\n>ok')).toBe('ok')
    expect(articleText('<style>secret</style foo="bar">ok')).toBe('ok')
    expect(articleText('<iframe src="x">secret</iframe\n>ok')).toBe('ok')
  })

  it('is not fooled by a closing tag that only starts the same', () => {
    expect(articleText('<script>a</scripty>secret</script>ok')).toBe('ok')
    expect(articleText('<script>a</scrip>secret</script>ok')).toBe('ok')
  })

  it('drops everything after an unclosed element it drops', () => {
    expect(articleText('<p>keep</p><script>secret <p>more secret</p>')).toBe('keep')
    expect(articleText('<p>keep</p><style>secret')).toBe('keep')
    expect(articleText('<p>keep</p><svg><text>secret</text>')).toBe('keep')
    expect(articleText('<p>keep</p><template><p>secret</p>')).toBe('keep')
    expect(articleText('<p>keep</p><iframe>secret')).toBe('keep')
    expect(articleText('<p>keep</p><script>secret</script')).toBe('keep')
  })

  it('counts nested elements of the same name', () => {
    expect(articleText('<svg><svg><text>a</text></svg><text>secret</text></svg>ok')).toBe('ok')
    expect(articleText('<template><template>a</template>secret</template>ok')).toBe('ok')
    expect(articleText('<object><object>a</object>secret</object>ok')).toBe('ok')
  })

  it('treats a self-closing svg as empty', () => {
    expect(articleText('a<svg/>b')).toBe('ab')
    expect(articleText('a<svg viewBox="0 0 1 1" />b<svg><svg/></svg>c')).toBe('abc')
  })

  it('does not end a dropped svg at a closing tag inside its script', () => {
    expect(articleText('<svg><script>"</svg>"</script><text>secret</text></svg>ok')).toBe('ok')
  })

  it('drops comments, including ones holding markup or >', () => {
    expect(articleText('a<!-- secret -->b')).toBe('ab')
    expect(articleText('<!-- <p>secret</p> --><p>ok</p>')).toBe('ok')
    expect(articleText('a<!-- x > y -- z -->b')).toBe('ab')
    expect(articleText('a<!---->b')).toBe('ab')
    expect(articleText('a<!-->b')).toBe('ab')
    expect(articleText('a<!--->b')).toBe('ab')
  })

  it('drops everything after an unclosed comment', () => {
    expect(articleText('<p>keep</p><!-- secret <p>more</p>')).toBe('keep')
  })

  it('skips a doctype, processing instructions and other declarations', () => {
    expect(articleText('<!DOCTYPE html><html><body><p>Hi</p></body></html>')).toBe('Hi')
    expect(articleText('<?xml version="1.0" encoding="utf-8"?><p>Hi</p>')).toBe('Hi')
    expect(articleText('<!ELEMENT x ANY>Hi')).toBe('Hi')
  })

  it('keeps CDATA content as literal text', () => {
    expect(articleText('<p><![CDATA[a < b & c &amp; d]]></p>')).toBe('a < b & c &amp; d')
    expect(articleText('<p>x</p><![CDATA[tail')).toBe('x\n\ntail')
  })
})

describe('articleText: code', () => {
  it('keeps the text of pre and its line breaks and indentation', () => {
    const html = '<p>Code:</p><pre>function f() {\n  return 1\n}</pre><p>Done</p>'
    expect(articleText(html)).toBe('Code:\n\nfunction f() {\n  return 1\n}\n\nDone')
  })

  it('keeps highlighted code inside pre as written', () => {
    const html =
      '<p>x</p><pre><code class="language-js"><span class="k">const</span> x = <span>1</span>\n' +
      '<span class="k">let</span>  y</code></pre>'
    expect(articleText(html)).toBe('x\n\nconst x = 1\nlet  y')
  })

  it('decodes entities inside pre', () => {
    expect(articleText('<p>x</p><pre>if (a &lt; b &amp;&amp; c &gt; d) {}</pre>')).toBe(
      'x\n\nif (a < b && c > d) {}'
    )
  })

  it('normalises line endings and trailing spaces inside pre', () => {
    expect(articleText('<p>x</p><pre>a   \r\n  b\rc\t</pre>')).toBe('x\n\na\n  b\nc')
  })

  it('keeps inline code text and collapses its spaces', () => {
    expect(articleText('<p>Run <code>npm   install</code> now</p>')).toBe('Run npm install now')
  })
})

describe('articleText: tags and attributes', () => {
  it('does not end a tag at a > inside a quoted attribute value', () => {
    expect(articleText('<a title="a > b">x</a>')).toBe('x')
    expect(articleText('<img alt=\'1 > 0\' src="x">text')).toBe('text')
    expect(articleText('<div data-x="<p>secret</p>">ok</div>')).toBe('ok')
    expect(articleText('<a title = "x > y" href=\'/a>b\'>link</a>')).toBe('link')
  })

  it('reads unquoted attribute values', () => {
    expect(articleText('<a href=/x class=y>link</a> text')).toBe('link text')
  })

  it('leaves a lone < that starts no tag as text', () => {
    expect(articleText('a < b')).toBe('a < b')
    expect(articleText('I <3 you')).toBe('I <3 you')
    expect(articleText('1 <= 2 and x <- y')).toBe('1 <= 2 and x <- y')
    expect(articleText('<p>a <</p>')).toBe('a <')
    expect(articleText('end<')).toBe('end<')
    expect(articleText('</ not a tag')).toBe('</ not a tag')
  })

  it('drops an unfinished tag at the end of the input', () => {
    expect(articleText('<p>keep</p><p class="x')).toBe('keep')
    expect(articleText('<p>keep</p><p class=x')).toBe('keep')
    expect(articleText("<p>keep</p><img alt='never closed>")).toBe('keep')
    expect(articleText('keep<p')).toBe('keep')
  })
})

describe('articleText: entities', () => {
  it('decodes decimal and hex character references', () => {
    expect(articleText('it&#39;s')).toBe("it's")
    expect(articleText('it&#x27;s &#X27;')).toBe("it's '")
    expect(articleText('&#x1F600; &#128512;')).toBe('\u{1F600} \u{1F600}')
    expect(articleText('&#0000065;')).toBe('A')
  })

  it('decodes a numeric reference with no semicolon', () => {
    expect(articleText('it&#39s')).toBe("it's")
  })

  it('reads 0x80 to 0x9F as Windows-1252, as browsers do', () => {
    expect(articleText('a&#150;b&#146;c&#128;')).toBe('a–b’c€')
  })

  it.each([
    ['amp', '&'],
    ['lt', '<'],
    ['gt', '>'],
    ['quot', '"'],
    ['apos', "'"],
    ['ndash', '–'],
    ['mdash', '—'],
    ['hellip', '…'],
    ['lsquo', '‘'],
    ['rsquo', '’'],
    ['ldquo', '“'],
    ['rdquo', '”'],
    ['laquo', '«'],
    ['raquo', '»'],
    ['copy', '©'],
    ['reg', '®'],
    ['trade', '™'],
    ['euro', '€'],
    ['pound', '£'],
    ['yen', '¥'],
    ['cent', '¢'],
    ['deg', '°'],
    ['middot', '·'],
    ['bull', '•'],
    ['times', '×'],
    ['divide', '÷'],
    ['eacute', 'é'],
    ['uuml', 'ü'],
    ['szlig', 'ß'],
    ['Ntilde', 'Ñ']
  ])('decodes &%s;', (name, char) => {
    expect(articleText(`x&${name};y`)).toBe(`x${char}y`)
  })

  it('turns &nbsp; into a space that collapses like any other', () => {
    expect(articleText('a&nbsp;b')).toBe('a b')
    expect(articleText('a&nbsp;&nbsp; &#160;b')).toBe('a b')
    expect(articleText('<p>&nbsp;</p><p>x</p>')).toBe('x')
  })

  it('removes soft hyphens', () => {
    expect(articleText('hy&shy;phen')).toBe('hyphen')
  })

  it('leaves unknown or incomplete entities as written', () => {
    expect(articleText('&bogus; &amp &Amp; AT&T & more')).toBe('&bogus; &amp &Amp; AT&T & more')
    expect(articleText('&AMP; &LT;')).toBe('& <')
    expect(articleText('&#; &#x; &#xZZ; &;')).toBe('&#; &#x; &#xZZ; &;')
  })

  it('turns invalid code points into U+FFFD', () => {
    expect(articleText('a&#0;b')).toBe('a�b')
    expect(articleText('a&#xD800;b&#xDFFF;c')).toBe('a�b�c')
    expect(articleText('a&#x110000;b')).toBe('a�b')
    expect(articleText('a&#99999999999999999999999;b')).toBe('a�b')
  })

  it('decodes after tags are read, so an encoded tag is text and never a tag', () => {
    expect(articleText('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>')
    expect(articleText('&lt;p&gt;not a paragraph&lt;/p&gt;more')).toBe('<p>not a paragraph</p>more')
    expect(articleText('&lt;!-- not a comment --&gt; shown')).toBe('<!-- not a comment --> shown')
  })

  it('decodes once only', () => {
    expect(articleText('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
  })

  it('does not decode attribute values into the text', () => {
    expect(articleText('<img alt="&lt;secret&gt;">x')).toBe('x')
  })
})

describe('articleText: malformed and hostile input', () => {
  it.each([
    '<',
    '<p',
    '<p class="x',
    "<p class='x",
    '</',
    '</p',
    '<!',
    '<!-',
    '<!--',
    '<![CDATA[',
    '<?',
    '&',
    '&#',
    '&#x',
    '&#x110000',
    '<script',
    '<script>',
    '</script>',
    '<svg',
    '<svg>',
    '</svg></svg></template>',
    '<a title=">',
    '>>>',
    '<<<',
    '<p><p><p>',
    '</p></p></div>',
    '\u0000<p>\u0000</p>',
    '\ud800<p>\udfff</p>'
  ])('never throws on %j', (html) => {
    expect(() => articleText(html)).not.toThrow()
    expect(typeof articleText(html)).toBe('string')
  })

  it('never throws on generated junk', () => {
    const alphabet = '<>/!-&#;"\'=apsvgcrit[] \n\tx0'
    let seed = 42
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed
    }
    for (let round = 0; round < 500; round++) {
      let html = ''
      const length = next() % 200
      for (let k = 0; k < length; k++) html += alphabet[next() % alphabet.length]
      expect(() => articleText(html)).not.toThrow()
    }
  })

  it('stays total when handed something that is not a string', () => {
    expect(articleText(undefined as unknown as string)).toBe('')
    expect(articleText(null as unknown as string)).toBe('')
  })
})

describe('articleText: fixtures', () => {
  it('turns a feed item into the expected text', () => {
    expect(articleText(fixture('feed-item.html'))).toBe(fixture('feed-item.txt').trim())
  })

  it('keeps the words of a whole blog page and nothing that is not text', () => {
    const out = articleText(fixture('blog-post.html'))
    expect(out).not.toContain('secret')
    expect(out).not.toMatch(/<\/?[a-z][^>]*>/i)
    expect(out).not.toContain('&rsquo;')
    expect(out.startsWith('Understanding the event loop\n\nNotes from the Terminal\n\n')).toBe(true)
    expect(out).toContain('\n\nHome\nArchive\nAbout\n\n')
    expect(out).toContain("Posted on 30 November 2026 by Sam O'Neil")
    expect(out).toContain(
      '\n\nThe event loop is the part of a JavaScript runtime that decides what runs next. It ' +
        'isn’t magic: it’s a queue, a stack and a rule about when one may touch the other.\n\n' +
        'Every setTimeout callback, every resolved Promise and every click handler waits its ' +
        'turn. The rule is simple — the stack must be empty before the loop takes the next task ' +
        '— but its consequences are not.\n\nTasks & microtasks\n\n'
    )
    expect(out).toContain('A microtask runs as soon as')
    expect(out).toContain(
      '\n\nfunction drain(queue, limit) {\n' +
        '  let done = 0\n' +
        '  while (queue.length > 0 && done < limit) {\n' +
        '    queue.shift()()\n' +
        '    done++\n' +
        '  }\n' +
        '  return done\n' +
        '}\n\nThe loop above is a toy'
    )
    expect(out).toContain('“Never block the event loop.” — every Node.js guide, ever')
    expect(out).toContain(
      '\n\nRun the oldest task to completion.\n' +
        'Run every microtask, including ones queued along the way.\n' +
        'Render, if the browser decides it’s time.\n\n'
    )
    expect(out).toContain('Fig. 1 – one turn of the loop.')
    expect(out).toContain('microtask… forever.')
    expect(out.endsWith("Subscribe\n\n© 2026 Sam O'Neil. Built with care.")).toBe(true)
  })

  it('reads a 2 MB page in under 200 ms', () => {
    const chunk = fixture('blog-post.html') + fixture('feed-item.html')
    const html = chunk.repeat(Math.ceil((2 * 1024 * 1024) / chunk.length))
    expect(html.length).toBeGreaterThanOrEqual(2 * 1024 * 1024)
    articleText(chunk) // warm up
    const start = performance.now()
    const out = articleText(html)
    const elapsed = performance.now() - start
    expect(out).toContain('function drain(queue, limit)')
    expect(out).not.toContain('secret')
    expect(elapsed).toBeLessThan(200)
  })
})

describe('summaryOffer', () => {
  const paragraph = (length: number): string => `<p>${'a'.repeat(length)}</p>`

  it('sets the threshold at 1,000 characters', () => {
    expect(MIN_SUMMARY_TEXT).toBe(1_000)
  })

  it('offers nothing for an article with media, however long its text', () => {
    expect(summaryOffer({ media: { kind: 'audio' } }, paragraph(5_000), true)).toBeNull()
    expect(summaryOffer({ media: { kind: 'video' } }, paragraph(5_000), false)).toBeNull()
  })

  it('is ready at the threshold and above', () => {
    expect(summaryOffer({}, paragraph(1_000), false)).toBe('ready')
    expect(summaryOffer({}, paragraph(1_001), true)).toBe('ready')
    expect(summaryOffer({ media: undefined }, paragraph(4_000), false)).toBe('ready')
  })

  it('needs the full article one character below the threshold, when it can be fetched', () => {
    expect(summaryOffer({}, paragraph(999), true)).toBe('needs-full')
    expect(summaryOffer({}, '', true)).toBe('needs-full')
  })

  it('offers nothing below the threshold when the full article cannot be fetched', () => {
    expect(summaryOffer({}, paragraph(999), false)).toBeNull()
    expect(summaryOffer({}, '', false)).toBeNull()
  })

  it('counts the plain text, not the markup', () => {
    const padded = `<div class="${'x'.repeat(2_000)}"><script>${'y'.repeat(2_000)}</script>${'a'.repeat(999)}</div>`
    expect(padded.length).toBeGreaterThan(1_000)
    expect(summaryOffer({}, padded, false)).toBeNull()
    expect(summaryOffer({}, `<p>${'a'.repeat(500)}</p><p>${'b'.repeat(498)}</p>`, false)).toBe(
      'ready'
    )
  })
})
