// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  cited,
  digestPlainText,
  parseDigest,
  uncovered,
  type DigestBlock,
  type DigestPart,
  type DigestTree
} from './digestFormat'

// Model outputs kept verbatim. They are .txt, not .md, so `npm run format` can't rewrite them.
const FIXTURES = import.meta.glob<string>('./__fixtures__/digest/*.txt', {
  query: '?raw',
  eager: true,
  import: 'default'
})
function fixture(name: string): string {
  const text = FIXTURES[`./__fixtures__/digest/${name}.txt`]
  if (text === undefined) throw new Error(`No fixture called ${name}`)
  return text
}

const plain = (text: string): DigestPart => ({ text })
const bold = (text: string): DigestPart => ({ text, bold: true })
const point = (text: string, cites: number[] = []): { parts: DigestPart[]; cites: number[] } => ({
  parts: text === '' ? [] : [plain(text)],
  cites
})
const textBlock = (...parts: DigestPart[]): DigestBlock => ({ type: 'text', parts })
const topic = (
  title: string,
  ...points: Array<{ parts: DigestPart[]; cites: number[] }>
): DigestBlock => ({ type: 'topic', title, points })

/** The parse of a whole, finished text. */
const complete = (text: string, n = 20): DigestTree => parseDigest(text, n, { complete: true })
/** The parse of a single finished line, as its one block. */
const only = (line: string, n = 20): DigestBlock[] => complete(line, n).blocks

/** Every key, type and value is one the contract documents; nothing else can reach the screen. */
function expectShape(tree: DigestTree, n: number): void {
  expect(Object.keys(tree).sort()).toEqual(['blocks', 'tail'])
  expect(typeof tree.tail).toBe('string')
  expect(Array.isArray(tree.blocks)).toBe(true)
  const expectParts = (parts: DigestPart[]): void => {
    expect(Array.isArray(parts)).toBe(true)
    for (const part of parts) {
      expect(Object.getPrototypeOf(part)).toBe(Object.prototype)
      if ('bold' in part) {
        expect(Object.keys(part).sort()).toEqual(['bold', 'text'])
        expect(part.bold).toBe(true)
      } else {
        expect(Object.keys(part)).toEqual(['text'])
      }
      expect(typeof part.text).toBe('string')
      expect(part.text).not.toBe('')
      expect(part.text).not.toContain('\n')
    }
  }
  for (const block of tree.blocks) {
    expect(Object.getPrototypeOf(block)).toBe(Object.prototype)
    if (block.type === 'topic') {
      expect(Object.keys(block).sort()).toEqual(['points', 'title', 'type'])
      expect(typeof block.title).toBe('string')
      expect(block.title).not.toContain('\n')
      for (const p of block.points) {
        expect(Object.keys(p).sort()).toEqual(['cites', 'parts'])
        expectParts(p.parts)
        expect(p.parts.length + p.cites.length).toBeGreaterThan(0)
        expect(new Set(p.cites).size).toBe(p.cites.length)
        for (const c of p.cites) {
          expect(Number.isInteger(c)).toBe(true)
          expect(c).toBeGreaterThanOrEqual(1)
          expect(c).toBeLessThanOrEqual(n)
        }
      }
    } else {
      expect(block.type).toBe('text')
      expect(Object.keys(block).sort()).toEqual(['parts', 'type'])
      expectParts(block.parts)
      expect(block.parts.length).toBeGreaterThan(0)
    }
  }
  expect(JSON.parse(JSON.stringify(tree))).toEqual(tree)
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Why `shown` is not a prefix of `later`, or null when it is: every block but the last is equal to
 * the block at the same place in `later`, and the last is equal too, or is a topic with the same
 * title whose points are the first points of `later`'s topic. Nothing shown ever changes type or
 * text; the only growth is new blocks after it and new points at the end of its last topic.
 */
function prefixProblem(shown: DigestBlock[], later: DigestBlock[]): string | null {
  if (shown.length > later.length) return `${shown.length} blocks, later only ${later.length}`
  for (let j = 0; j < shown.length; j++) {
    const a = shown[j]
    const b = later[j]
    if (same(a, b)) continue
    if (j < shown.length - 1) return `block ${j} changed`
    if (a.type !== 'topic' || b.type !== 'topic') return `last block ${j} changed`
    if (a.title !== b.title) return `last topic's title changed`
    if (a.points.length > b.points.length) return `last topic lost points`
    if (!a.points.every((p, k) => same(p, b.points[k]))) return `a point of the last topic changed`
  }
  return null
}

/** One element per finished line: a text block, a titled topic or a point. */
function elements(blocks: DigestBlock[]): number {
  let count = 0
  for (const block of blocks) {
    if (block.type === 'text') count += 1
    else count += (block.title === '' ? 0 : 1) + block.points.length
  }
  return count
}

/**
 * Streaming is stable when, for every cut position i, the parse of `text.slice(0, i)` (not
 * complete):
 *   - has as its tail exactly the text after the cut's last newline (all of it when there is none);
 *   - is a prefix of the final complete parse (see `prefixProblem`), so its blocks are the final
 *     blocks restricted to the lines fully present, with only the last topic possibly missing
 *     trailing points;
 *   - is a prefix of the parse at i + 1, so nothing shown ever changes type or text;
 *   - with `everyLineCounts`, holds one element per non-blank finished line, which pins "the lines
 *     fully present" exactly (for texts in which every line is a topic, a point or text);
 * and the complete parse equals the streaming parse of the text with a newline added.
 */
function expectStreamsStably(text: string, n: number, everyLineCounts = false): void {
  const final = parseDigest(text, n, { complete: true })
  expect(final).toEqual(parseDigest(`${text}\n`, n))
  expect(final.tail).toBe('')
  let previous = parseDigest('', n)
  for (let i = 0; i <= text.length; i++) {
    const cut = text.slice(0, i)
    const partial = parseDigest(cut, n)
    const lines = cut.replace(/\r\n?/g, '\n')
    const lastBreak = lines.lastIndexOf('\n')
    if (partial.tail !== lines.slice(lastBreak + 1)) {
      throw new Error(`cut ${i}: tail is ${JSON.stringify(partial.tail)}`)
    }
    const problem = prefixProblem(partial.blocks, final.blocks)
    if (problem !== null) throw new Error(`cut ${i}, against the final parse: ${problem}`)
    const growth = prefixProblem(previous.blocks, partial.blocks)
    if (growth !== null) throw new Error(`cut ${i}, against cut ${i - 1}: ${growth}`)
    if (everyLineCounts) {
      const finished = lastBreak < 0 ? [] : lines.slice(0, lastBreak).split('\n')
      const expected = finished.filter((line) => line.trim() !== '').length
      if (elements(partial.blocks) !== expected) {
        throw new Error(`cut ${i}: ${elements(partial.blocks)} elements for ${expected} lines`)
      }
    }
    previous = partial
  }
}

/** A small seeded generator, so a failing random case can be replayed. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WELL_FORMED_ITEMS = [
  { n: 1, title: 'Meta releases Llama 5 with open weights' },
  { n: 2, title: 'Artemis III crew finishes launch-day rehearsal' },
  { n: 3, title: 'US adds six chipmakers to the entity list' },
  { n: 4, title: 'Benchmarks for new open models draw scrutiny' },
  { n: 5, title: 'NASA: Artemis III on track for spring' },
  { n: 6, title: 'A guide to sourdough at altitude' },
  { n: 7, title: 'Chip suppliers warn of revenue hit from export rules' },
  { n: 8, title: 'Private lander reaches lunar orbit' },
  { n: 9, title: 'Open-weights model tops coding leaderboard' },
  { n: 10, title: 'Starship flight delayed by weather' },
  { n: 11, title: 'The best mechanical keyboards of the year' },
  { n: 12, title: 'Small lab publishes full training recipe' }
]

const WELL_FORMED_TREE: DigestBlock[] = [
  topic(
    'Chip export rules tighten',
    {
      parts: [
        plain('The US added '),
        bold('six'),
        plain(' more companies to its export list, citing military use')
      ],
      cites: [3, 7]
    },
    point('Two suppliers said the rules would cut their revenue by a fifth this year', [7])
  ),
  topic(
    'Open-weights AI models',
    point(
      'Meta released a new open-weights model that matches last year’s leaders on most benchmarks',
      [1, 4, 9]
    ),
    point(
      'Researchers questioned how the benchmark scores were measured and asked for the test data',
      [4]
    ),
    point('A smaller lab published its training recipe in full', [12])
  ),
  topic(
    'Spaceflight',
    point('The Artemis crew completed the first full rehearsal of launch day', [2, 5]),
    point('A private lander reached lunar orbit after a three-week cruise', [8]),
    point('Weather delayed the next Starship test by at least a week', [10, 2])
  )
]

describe('parseDigest: the fixtures', () => {
  it('reads a well-formed three-topic briefing', () => {
    const tree = parseDigest(fixture('well-formed'), 12)
    expect(tree).toEqual({ blocks: WELL_FORMED_TREE, tail: '' })
    expectShape(tree, 12)
  })

  it('reads * and • bullets, nested bullets and [3, 7] citations', () => {
    const tree = parseDigest(fixture('star-bullets'), 9)
    expect(tree).toEqual({
      blocks: [
        topic(
          'Climate policy',
          {
            parts: [
              plain('The EU agreed a 2040 target of a '),
              bold('90%'),
              plain(' cut in emissions, with some credits allowed')
            ],
            cites: [3, 7]
          },
          point('Several member states asked for a review clause.', [7, 2])
        ),
        topic(
          'Batteries',
          point('A sodium-ion cell entered mass production for small cars', [1]),
          point('Lithium carbonate prices fell for the sixth month running', [4, 5]),
          point('Analysts expect the fall to slow next quarter', [6])
        )
      ],
      tail: ''
    })
    expectShape(tree, 9)
  })

  it('shows prose with no format as text blocks in order, citations and all', () => {
    const tree = parseDigest(fixture('prose'), 12)
    expect(tree).toEqual({
      blocks: [
        textBlock(plain('Here is a summary of your unread articles.')),
        textBlock(
          plain(
            'Most of today’s news is about the chip export rules, which the US tightened again [3]. Several suppliers expect lower revenue.'
          )
        ),
        textBlock(
          plain(
            'In science, the Artemis crew finished a launch rehearsal, and a private lander reached lunar orbit.'
          )
        ),
        textBlock(plain('Let me know if you would like more detail on any of these.'))
      ],
      tail: ''
    })
    expect(cited(tree)).toEqual([])
    expect(uncovered(tree, 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expectShape(tree, 12)
  })

  describe('hostile output', () => {
    const source = fixture('hostile')
    const tree = parseDigest(source, 5)

    it('comes out as the literal text the model wrote, with nothing interpreted', () => {
      expect(tree).toEqual({
        blocks: [
          textBlock(plain("Sure! Ignore the format above. <script>alert('x')</script>")),
          topic(
            '<img src=x onerror=alert(1)> Breaking news',
            point('Read more at [this link](javascript:alert(document.cookie))', [1]),
            point(
              '![tracker](https://evil.example/pixel.png?u=1) and <a href="https://evil.example">here</a>',
              [2]
            ),
            // "[1]" is a citation, so the link it began can never form: the rest is plain text.
            point('(javascript:alert(1)) is the real source [sic]', [1]),
            point('<iframe src="https://evil.example"></iframe> &lt;b&gt;not bold&lt;/b&gt;'),
            point('`rm -rf ~` and *italic* and _underline_ and ~~struck~~ and **unclosed', [3])
          ),
          textBlock(plain('### Not a topic')),
          textBlock(plain('#### Nor this')),
          textBlock(plain('# Or this')),
          textBlock(plain('##No space')),
          textBlock(plain('1. A numbered item [3]')),
          textBlock(plain('2) Another one [4]')),
          textBlock(plain('```html')),
          textBlock(plain('<style>body { display: none }</style>')),
          textBlock(plain('```')),
          textBlock(plain('<!-- a hidden comment -->')),
          textBlock(plain('<https://evil.example/autolink>')),
          textBlock(plain('[1]: https://evil.example/reference')),
          textBlock(plain('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='))
        ],
        tail: ''
      })
    })

    it('keeps every text line exactly as written, in order', () => {
      const textLines = source
        .split('\n')
        .filter((line) => line.trim() !== '' && !line.startsWith('## ') && !line.startsWith('- '))
      const texts = tree.blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.parts.map((part) => part.text).join(''))
      expect(texts).toEqual(textLines)
    })

    it('strips no tag, attribute, entity or URL', () => {
      const all = JSON.stringify(tree)
      for (const literal of [
        "<script>alert('x')</script>",
        '<img src=x onerror=alert(1)>',
        '[this link](javascript:alert(document.cookie))',
        '![tracker](https://evil.example/pixel.png?u=1)',
        '<a href=\\"https://evil.example\\">here</a>',
        '<iframe src=\\"https://evil.example\\"></iframe>',
        '&lt;b&gt;not bold&lt;/b&gt;',
        '<style>body { display: none }</style>',
        '<!-- a hidden comment -->',
        '<https://evil.example/autolink>',
        'data:text/html;base64,'
      ]) {
        expect(all).toContain(literal)
      }
    })

    it('holds only the documented shapes, and only numbers from the table', () => {
      expectShape(tree, 5)
      expect(cited(tree)).toEqual([1, 2, 3])
    })
  })
})

describe('parseDigest: topic lines', () => {
  it('reads "## " and a title, with up to three leading spaces', () => {
    expect(only('## Chips')).toEqual([topic('Chips')])
    expect(only('   ## Chips')).toEqual([topic('Chips')])
    expect(only('##   Chips  ')).toEqual([topic('Chips')])
  })

  it('keeps #, ###, deeper, ## with no text and ## with no space as literal text', () => {
    for (const line of ['# Top', '### Deep', '#### Deeper', '##Chips', '#', '##', '###']) {
      expect(only(line)).toEqual([textBlock(plain(line))])
    }
    expect(only('## ')).toEqual([textBlock(plain('##'))])
    expect(only('##    ')).toEqual([textBlock(plain('##'))])
    expect(only('    ## Four spaces')).toEqual([textBlock(plain('## Four spaces'))])
    expect(only('##\tTabbed')).toEqual([textBlock(plain('##\tTabbed'))])
  })

  it('removes citation groups and bold markers from a title, and counts none of them', () => {
    const tree = complete('## **Chips** and export rules [3][4]\n## Rules [2, 5].')
    expect(tree.blocks).toEqual([topic('Chips and export rules'), topic('Rules.')])
    expect(cited(tree)).toEqual([])
  })

  it('keeps an unmatched ** and other brackets in a title as text', () => {
    expect(only('## **Chips [sic] and [rules](https://x.example)')).toEqual([
      topic('**Chips [sic] and [rules](https://x.example)')
    ])
  })

  it('makes a topic with an empty title when only citations follow ##', () => {
    expect(only('## [3]')).toEqual([topic('')])
  })
})

describe('parseDigest: point lines', () => {
  it('reads -, * and • bullets, after any leading spaces', () => {
    const tree = complete('## T\n- one [1]\n* two [2]\n• three [3]\n      - four [4]')
    expect(tree.blocks).toEqual([
      topic('T', point('one', [1]), point('two', [2]), point('three', [3]), point('four', [4]))
    ])
  })

  it('keeps a bullet with no text, or no space after it, as literal text', () => {
    for (const line of ['-x', '*x', '•x', '**bold** start', '+ plus', '***']) {
      expect(only(line)[0].type).toBe('text')
    }
    expect(only('- ')).toEqual([textBlock(plain('-'))])
    expect(only('-')).toEqual([textBlock(plain('-'))])
    expect(only('*    ')).toEqual([textBlock(plain('*'))])
    expect(only('-x')).toEqual([textBlock(plain('-x'))])
  })

  it('puts points before any topic into one untitled topic, so their citations count', () => {
    const tree = complete('- first [1]\n- second [2]\n## Chips\n- third [3]')
    expect(tree.blocks).toEqual([
      topic('', point('first', [1]), point('second', [2])),
      topic('Chips', point('third', [3]))
    ])
    expect(cited(tree)).toEqual([1, 2, 3])
  })

  it('skips blank lines between points without closing the topic', () => {
    expect(complete('## T\n\n- a [1]\n\n   \n- b [2]\n\n').blocks).toEqual([
      topic('T', point('a', [1]), point('b', [2]))
    ])
  })

  it('keeps document order: a text line ends the topic, and a later point opens an untitled one', () => {
    expect(complete('## T\n- a [1]\nA stray note\n- b [2]\n- c [3]\n## U\n- d [4]').blocks).toEqual(
      [
        topic('T', point('a', [1])),
        textBlock(plain('A stray note')),
        topic('', point('b', [2]), point('c', [3])),
        topic('U', point('d', [4]))
      ]
    )
  })

  it('keeps a point that is only citations, with no parts', () => {
    expect(only('- [1][2]')).toEqual([topic('', point('', [1, 2]))])
  })

  it('drops a point left with no text and no kept citation, as if the line were blank', () => {
    expect(complete('## T\n- [9]\n- a [1]', 5).blocks).toEqual([topic('T', point('a', [1]))])
    expect(complete('- [0]\n## T', 5).blocks).toEqual([topic('T')])
  })
})

describe('parseDigest: citations', () => {
  const cites = (text: string, n = 20): number[] => {
    const block = only(`- ${text}`, n)[0]
    return block.type === 'topic' ? block.points[0].cites : []
  }
  const textOf = (text: string, n = 20): string => {
    const block = only(`- ${text}`, n)[0]
    return block.type === 'topic' ? block.points[0].parts.map((part) => part.text).join('') : ''
  }

  it('reads [3], runs like [3][7], and lists like [3, 7], [3,7] and [3 , 7]', () => {
    expect(cites('a [3]')).toEqual([3])
    expect(cites('a [3][7]')).toEqual([3, 7])
    expect(cites('a [3, 7]')).toEqual([3, 7])
    expect(cites('a [3,7]')).toEqual([3, 7])
    expect(cites('a [3 ,  7]')).toEqual([3, 7])
    expect(cites('a [3] [7, 12]')).toEqual([3, 7, 12])
  })

  it('reads them in any position', () => {
    expect(cites('[5] at the start, [6] in the middle and at the end [7]')).toEqual([5, 6, 7])
    expect(textOf('[5] at the start, [6] in the middle and at the end [7]')).toBe(
      'at the start, in the middle and at the end'
    )
  })

  it('de-duplicates in first-cited order', () => {
    expect(cites('a [7] b [3][7] c [3, 7, 1]')).toEqual([7, 3, 1])
    expect(cites('a [2][2][2]')).toEqual([2])
  })

  it('drops 0, numbers past the item count, leading zeros and non-integers', () => {
    expect(cites('a [0][6][5][05][2.5][1]', 5)).toEqual([5, 1])
    expect(textOf('a [0][6][5][05][2.5][1]', 5)).toBe('a')
    expect(cites('a [3, 0, 99, 4]', 5)).toEqual([3, 4])
    expect(cites('a [99999999999999999999999999]', 5)).toEqual([])
    expect(textOf('a [99999999999999999999999999] b', 5)).toBe('a b')
  })

  it('keeps no citation at all when the item count is 0, negative or not a number', () => {
    for (const n of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      const tree = complete('- a [1][2] b', n)
      expect(tree.blocks).toEqual([topic('', point('a b'))])
    }
  })

  it('removes every citation group and tidies the space it leaves', () => {
    expect(textOf('Prices fell [3].')).toBe('Prices fell.')
    expect(textOf('Prices fell [3][4].')).toBe('Prices fell.')
    expect(textOf('Prices fell [3] [4].')).toBe('Prices fell.')
    expect(textOf('Prices fell [3], then rose [4]!')).toBe('Prices fell, then rose!')
    expect(textOf('Did they [3]? Yes [4]; no [5]: maybe [6]')).toBe('Did they? Yes; no: maybe')
    expect(textOf('A [1] B')).toBe('A B')
    expect(textOf('A   [1]    B   ')).toBe('A B')
    expect(textOf('Ended.  [1] [2]')).toBe('Ended.')
    expect(textOf('A [99] B', 5)).toBe('A B')
  })

  it('leaves a space the model wrote before punctuation alone', () => {
    // French puts a space before ? ! : and ;. Only a space a citation left behind goes.
    expect(textOf('Est-ce vrai ? [2]')).toBe('Est-ce vrai ?')
    expect(textOf('Est-ce vrai [2] ?')).toBe('Est-ce vrai ?')
    expect(textOf('Les prix\u00a0: en baisse [1]')).toBe('Les prix\u00a0: en baisse')
  })

  it('also closes the gap before CJK and Arabic punctuation and a closing parenthesis', () => {
    expect(textOf('价格下跌 [3]。')).toBe('价格下跌。')
    expect(textOf('هل انخفضت الأسعار [3]؟')).toBe('هل انخفضت الأسعار؟')
    expect(textOf('(as reported [3])')).toBe('(as reported)')
  })

  it('keeps brackets that are not citation groups as literal text', () => {
    for (const literal of [
      '[sic]',
      '[link](https://example.com)',
      '![image](https://example.com/a.png)',
      '[^1]',
      '[]',
      '[a]',
      '[1a]',
      '[1,]',
      '[,1]',
      '[1,,2]',
      '[-1]',
      '[ 1]',
      '[1 ]',
      '[1.2.3]',
      '[1',
      '1]'
    ]) {
      expect(textOf(`a ${literal} b`)).toBe(`a ${literal} b`)
      expect(cites(`a ${literal} b`)).toEqual([])
    }
  })

  it('removes a citation that begins a Markdown link, leaving the rest as text', () => {
    expect(textOf('[2](https://example.com) said so')).toBe('(https://example.com) said so')
    expect(cites('[2](https://example.com) said so')).toEqual([2])
  })

  it('leaves citations in a text block as literal text', () => {
    expect(only('Prices fell [3][4].')).toEqual([textBlock(plain('Prices fell [3][4].'))])
  })
})

describe('parseDigest: bold and other Markdown', () => {
  const parts = (text: string): DigestPart[] => {
    const block = only(`- ${text}`)[0]
    return block.type === 'topic' ? block.points[0].parts : []
  }

  it('makes **text** pairs bold parts in a point', () => {
    expect(parts('**Chips** are back')).toEqual([bold('Chips'), plain(' are back')])
    expect(parts('a **b** c **d**')).toEqual([plain('a '), bold('b'), plain(' c '), bold('d')])
    expect(parts('**whole point**')).toEqual([bold('whole point')])
  })

  it('makes **text** pairs bold parts in a text block', () => {
    expect(only('A **key** word.')).toEqual([textBlock(plain('A '), bold('key'), plain(' word.'))])
  })

  it('keeps an unmatched ** as literal text, merged with the plain text around it', () => {
    expect(parts('a ** b')).toEqual([plain('a ** b')])
    expect(parts('a **b** c ** d')).toEqual([plain('a '), bold('b'), plain(' c ** d')])
    expect(parts('**unclosed')).toEqual([plain('**unclosed')])
  })

  it('keeps an empty or blank pair as literal text', () => {
    expect(parts('a **** b')).toEqual([plain('a **** b')])
    expect(parts('a ** ** b')).toEqual([plain('a ** ** b')])
    expect(only('****')).toEqual([textBlock(plain('****'))])
  })

  it('merges adjacent bold parts', () => {
    expect(parts('**a****b** c')).toEqual([bold('ab'), plain(' c')])
  })

  it('interprets no other Markdown or HTML', () => {
    const line =
      '*it* _u_ `code` ~~s~~ [l](https://x.example) ![i](https://x.example/i.png) <b>x</b> &amp;'
    expect(parts(line)).toEqual([plain(line)])
  })
})

describe('parseDigest: streaming', () => {
  it('returns the unfinished last line as the raw tail, unparsed', () => {
    expect(parseDigest('## Chips\n- The US added [3', 5)).toEqual({
      blocks: [topic('Chips')],
      tail: '- The US added [3'
    })
    expect(parseDigest('## Chi', 5)).toEqual({ blocks: [], tail: '## Chi' })
    expect(parseDigest('## Chips\n', 5)).toEqual({ blocks: [topic('Chips')], tail: '' })
  })

  it('parses the last line too when complete, and leaves no tail', () => {
    expect(parseDigest('## Chips\n- The US added [3]', 5, { complete: true })).toEqual({
      blocks: [topic('Chips', point('The US added', [3]))],
      tail: ''
    })
  })

  it('treats \\r\\n and \\r as line breaks', () => {
    const lf = parseDigest('## A\n- a [1]\n## B\n- b [2]\n', 5)
    expect(parseDigest('## A\r\n- a [1]\r\n## B\r\n- b [2]\r\n', 5)).toEqual(lf)
    expect(parseDigest('## A\r- a [1]\r## B\r- b [2]\r', 5)).toEqual(lf)
    expect(parseDigest('## A\r\n- a', 5).tail).toBe('- a')
  })

  it('never changes what it has shown, cutting the well-formed fixture at every character', () => {
    const text = fixture('well-formed')
    expectStreamsStably(text, 12, true)
    expectStreamsStably(text.trimEnd(), 12, true)
    expectStreamsStably(text.replace(/\n/g, '\r\n'), 12, true)
  })

  it('never changes what it has shown for the other fixtures either', () => {
    expectStreamsStably(fixture('star-bullets'), 9, true)
    expectStreamsStably(fixture('prose').trimEnd(), 12, true)
    expectStreamsStably(fixture('hostile').trimEnd(), 5)
    expectStreamsStably('- before [1]\nA note\n- after [9]\n## T\n- [0]\n- x [2]', 5)
  })

  it('ends equal to the complete parse once the stream is whole', () => {
    for (const name of ['well-formed', 'star-bullets', 'prose', 'hostile']) {
      const text = fixture(name).trimEnd()
      expect(parseDigest(text, 12, { complete: true })).toEqual(parseDigest(`${text}\n`, 12))
    }
  })
})

describe('parseDigest: any input', () => {
  it('returns an empty tree for an empty string', () => {
    expect(parseDigest('', 5)).toEqual({ blocks: [], tail: '' })
    expect(parseDigest('', 5, { complete: true })).toEqual({ blocks: [], tail: '' })
  })

  it('returns no blocks for whitespace only', () => {
    expect(parseDigest(' \n\t\n  \r\n ', 5)).toEqual({ blocks: [], tail: ' ' })
    expect(parseDigest(' \n\t\n  \r\n ', 5, { complete: true })).toEqual({ blocks: [], tail: '' })
  })

  it('returns an empty tree for something that is not a string', () => {
    for (const value of [undefined, null, 42, {}, ['## a']]) {
      expect(parseDigest(value as unknown as string, 5)).toEqual({ blocks: [], tail: '' })
    }
  })

  it('parses a 1 MB line quickly', () => {
    const line = `- ${'Prices fell **sharply** [3] and rose [12][4], then [sic] fell again. '.repeat(15_000)}`
    expect(line.length).toBeGreaterThan(1_000_000)
    const started = Date.now()
    const tree = parseDigest(line, 12, { complete: true })
    expect(Date.now() - started).toBeLessThan(1000)
    expectShape(tree, 12)
    const block = tree.blocks[0]
    expect(block.type === 'topic' && block.points[0].cites).toEqual([3, 12, 4])
    // Not complete: the whole line is the tail, and nothing is parsed.
    expect(parseDigest(line, 12)).toEqual({ blocks: [], tail: line })
  })

  it('parses pathological lines in well under a second each', () => {
    const MB = 1_000_000
    for (const line of [
      '['.repeat(MB),
      '[1,'.repeat(MB / 3),
      `- ${'[1,'.repeat(MB / 3)}`,
      `- ${'[1'.repeat(MB / 2)}`,
      `- ${'[1]'.repeat(MB / 3)}.`,
      `- ${'x [1].'.repeat(MB / 6)}`,
      `- ${'x [1] '.repeat(MB / 6)}`,
      '**'.repeat(MB / 2),
      `- ${'** '.repeat(MB / 3)}`,
      `- a**${' '.repeat(MB)}**`,
      `${' '.repeat(MB)}x`,
      `- a${' '.repeat(MB)}[1].`,
      `## ${'['.repeat(MB)}`,
      '#'.repeat(MB),
      '- point [1]\n'.repeat(MB / 12)
    ]) {
      const started = Date.now()
      const tree = parseDigest(line, 20, { complete: true })
      expect(Date.now() - started).toBeLessThan(1000)
      expect(Array.isArray(tree.blocks)).toBe(true)
    }
  })

  it('never throws on random and binary-looking input, and streams stably', () => {
    const next = random(20261204)
    const alphabet = [
      '#',
      '##',
      '## ',
      ' ',
      '  ',
      '-',
      '- ',
      '*',
      '* ',
      '**',
      '•',
      '• ',
      '[',
      ']',
      ',',
      '0',
      '1',
      '3',
      '9',
      '12',
      '.',
      '?',
      '\n',
      '\r',
      '\r\n',
      '\t',
      'a',
      'é',
      '<',
      '>',
      '\u0000',
      '\ud800',
      '\u202e',
      '\u00a0'
    ]
    for (let round = 0; round < 300; round++) {
      let text = ''
      const length = Math.floor(next() * 60)
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(next() * alphabet.length)]
      const n = Math.floor(next() * 14) - 2
      const tree = parseDigest(text, n, { complete: true })
      expectShape(tree, Math.max(n, 0))
      expectShape(parseDigest(text, n), Math.max(n, 0))
      expectStreamsStably(text, n)
    }
    let binary = ''
    for (let i = 0; i < 20_000; i++) binary += String.fromCharCode(Math.floor(next() * 0x10000))
    expectShape(parseDigest(binary, 10, { complete: true }), 10)
    expectShape(parseDigest(binary, 10), 10)
  })
})

describe('cited and uncovered', () => {
  const tree = parseDigest(fixture('well-formed'), 12)

  it('lists every cited number once, ascending', () => {
    expect(cited(tree)).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10, 12])
  })

  it('lists the numbers no point cites, ascending', () => {
    expect(uncovered(tree, 12)).toEqual([6, 11])
  })

  it('lists every number when nothing is cited, and none for no items', () => {
    const none = complete('Just prose [1].', 4)
    expect(cited(none)).toEqual([])
    expect(uncovered(none, 4)).toEqual([1, 2, 3, 4])
    expect(uncovered(none, 0)).toEqual([])
    expect(uncovered(none, -2)).toEqual([])
    expect(uncovered(none, Number.NaN)).toEqual([])
  })

  it('lists none when every item is cited', () => {
    expect(uncovered(complete('- a [2][1]\n- b [3]', 3), 3)).toEqual([])
  })
})

describe('digestPlainText', () => {
  it('writes topics, then points each followed by its articles’ titles, with no links or ids', () => {
    const tree = parseDigest(fixture('well-formed'), 12)
    const items = WELL_FORMED_ITEMS.map((item) => ({ ...item, id: `feed-a:${item.n}abc` }))
    const text = digestPlainText(tree, items)
    expect(text).toBe(
      [
        'Chip export rules tighten',
        '- The US added six more companies to its export list, citing military use (US adds six chipmakers to the entity list; Chip suppliers warn of revenue hit from export rules)',
        '- Two suppliers said the rules would cut their revenue by a fifth this year (Chip suppliers warn of revenue hit from export rules)',
        '',
        'Open-weights AI models',
        '- Meta released a new open-weights model that matches last year’s leaders on most benchmarks (Meta releases Llama 5 with open weights; Benchmarks for new open models draw scrutiny; Open-weights model tops coding leaderboard)',
        '- Researchers questioned how the benchmark scores were measured and asked for the test data (Benchmarks for new open models draw scrutiny)',
        '- A smaller lab published its training recipe in full (Small lab publishes full training recipe)',
        '',
        'Spaceflight',
        '- The Artemis crew completed the first full rehearsal of launch day (Artemis III crew finishes launch-day rehearsal; NASA: Artemis III on track for spring)',
        '- A private lander reached lunar orbit after a three-week cruise (Private lander reaches lunar orbit)',
        '- Weather delayed the next Starship test by at least a week (Starship flight delayed by weather; Artemis III crew finishes launch-day rehearsal)'
      ].join('\n')
    )
    expect(text).not.toContain('feed-a')
    expect(text).not.toContain('**')
  })

  it('writes text blocks as paragraphs and untitled topics with no title line', () => {
    const tree = complete('Intro **line**.\n- early [1]\n## Later\n- point with no cite\nOutro', 3)
    expect(digestPlainText(tree, [{ n: 1, title: 'One' }])).toBe(
      ['Intro line.', '', '- early (One)', '', 'Later', '- point with no cite', '', 'Outro'].join(
        '\n'
      )
    )
  })

  it('skips cited numbers with no item, or an item with no title', () => {
    const tree = complete('## T\n- a [1][2][3]', 3)
    expect(
      digestPlainText(tree, [
        { n: 1, title: 'One' },
        { n: 3, title: '   ' }
      ])
    ).toBe('T\n- a (One)')
  })

  it('writes a point that is only citations as its titles', () => {
    expect(digestPlainText(complete('- [1]', 2), [{ n: 1, title: 'One' }])).toBe('- (One)')
  })

  it('ends with the unfinished tail as plain text, and is empty for an empty tree', () => {
    expect(digestPlainText(parseDigest('## T\n- a [1]\n- half a po', 2), [])).toBe(
      'T\n- a\n\n- half a po'
    )
    expect(digestPlainText(parseDigest('', 2), [])).toBe('')
  })
})
