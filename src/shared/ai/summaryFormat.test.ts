// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { InlinePart } from './inline'
import { parseSummary, summaryPlainText, type SummaryTree } from './summaryFormat'

const plain = (text: string): InlinePart => ({ text })
const bold = (text: string): InlinePart => ({ text, bold: true })
/** A paragraph or point that is one plain run. */
const line = (text: string): InlinePart[] => [plain(text)]

const final = (text: string): SummaryTree => parseSummary(text, { final: true })

const WELL_FORMED = [
  'The city council approved a **four-year** transit plan after a long debate.',
  '',
  '- Bus fares stay flat until **2028**.',
  '- Two new tram lines open in the east.',
  '- Funding comes from a parking levy and a state grant.',
  '- Critics say the timeline is too slow.'
].join('\n')

const WELL_FORMED_TREE: SummaryTree = {
  lead: [
    [
      plain('The city council approved a '),
      bold('four-year'),
      plain(' transit plan after a long debate.')
    ]
  ],
  points: [
    [plain('Bus fares stay flat until '), bold('2028'), plain('.')],
    line('Two new tram lines open in the east.'),
    line('Funding comes from a parking levy and a state grant.'),
    line('Critics say the timeline is too slow.')
  ],
  tail: ''
}

/** Every part is a plain object with a string `text` and, at most, `bold: true`. */
function expectInert(tree: SummaryTree, source: string): void {
  for (const paragraph of [...tree.lead, ...tree.points]) {
    for (const part of paragraph) {
      expect(Object.keys(part).every((key) => key === 'text' || key === 'bold')).toBe(true)
      expect(typeof part.text).toBe('string')
      if ('bold' in part) expect(part.bold).toBe(true)
      expect(part.text).not.toBe('')
      expect(part.text).not.toMatch(/[\r\n]/)
      // Literal input characters only: every run is a piece of what the model wrote.
      expect(source.includes(part.text)).toBe(true)
    }
  }
  expect(typeof tree.tail).toBe('string')
}

describe('parseSummary', () => {
  it('reads a lead and four points, with bold', () => {
    expect(final(WELL_FORMED)).toEqual(WELL_FORMED_TREE)
  })

  it('takes -, * and • bullets, with spaces or a tab before them', () => {
    const tree = final(['- dash', '* star', '• dot', '   - indented', '\t* tabbed'].join('\n'))
    expect(tree.lead).toEqual([])
    expect(tree.points).toEqual([
      line('dash'),
      line('star'),
      line('dot'),
      line('indented'),
      line('tabbed')
    ])
  })

  it('needs the space after a bullet, and drops empty points', () => {
    const tree = final(['-no space', '*emphasis*', '- ', '*   ', '•', '- kept'].join('\n'))
    expect(tree.lead).toEqual([line('-no space'), line('*emphasis*'), line('•')])
    expect(tree.points).toEqual([line('kept')])
  })

  it('keeps consecutive lead lines as separate paragraphs and skips blank lines', () => {
    const tree = final('First sentence.\nSecond sentence.\n\n\n  Third, indented.  ')
    expect(tree.lead).toEqual([
      line('First sentence.'),
      line('Second sentence.'),
      line('Third, indented.')
    ])
    expect(tree.points).toEqual([])
  })

  it('puts a line after the points in the lead', () => {
    const tree = final('Lead.\n- One\n- Two\nA closing remark.')
    expect(tree.lead).toEqual([line('Lead.'), line('A closing remark.')])
    expect(tree.points).toEqual([line('One'), line('Two')])
  })

  it('shows output with no points as lead only', () => {
    expect(final('Just a paragraph.\nAnd another.')).toEqual({
      lead: [line('Just a paragraph.'), line('And another.')],
      points: [],
      tail: ''
    })
  })

  it('shows output with only points as points only', () => {
    expect(final('- One\n- Two')).toEqual({
      lead: [],
      points: [line('One'), line('Two')],
      tail: ''
    })
  })

  describe('streaming', () => {
    it('keeps the unfinished last line raw in tail until final', () => {
      const tree = parseSummary('Lead sentence.\n- First point\n- Second **po')
      expect(tree.lead).toEqual([line('Lead sentence.')])
      expect(tree.points).toEqual([line('First point')])
      expect(tree.tail).toBe('- Second **po')

      const done = final('Lead sentence.\n- First point\n- Second **po')
      expect(done.points).toEqual([line('First point'), line('Second **po')])
      expect(done.tail).toBe('')
    })

    it('has an empty tail when the text ends with a line break', () => {
      expect(parseSummary(WELL_FORMED + '\n')).toEqual(WELL_FORMED_TREE)
    })

    it('treats a single unfinished line as all tail', () => {
      expect(parseSummary('  The council **app')).toEqual({
        lead: [],
        points: [],
        tail: '  The council **app'
      })
    })

    it('is stable at every cut position of the fixture', () => {
      const full = final(WELL_FORMED)
      expect(full).toEqual(WELL_FORMED_TREE)
      for (let i = 0; i <= WELL_FORMED.length; i++) {
        const cut = WELL_FORMED.slice(0, i)
        const partial = parseSummary(cut)
        expectInert(partial, WELL_FORMED)
        // The tail is exactly the text after the cut's last line break.
        expect(partial.tail).toBe(cut.slice(cut.lastIndexOf('\n') + 1))
        // Finished lines parse exactly as they do in the whole text.
        expect(partial.lead).toEqual(full.lead.slice(0, partial.lead.length))
        expect(partial.points).toEqual(full.points.slice(0, partial.points.length))

        const closed = final(cut)
        expectInert(closed, WELL_FORMED)
        expect(closed.tail).toBe('')
      }
    })

    it('reads \\r\\n and \\r line endings like \\n', () => {
      expect(final(WELL_FORMED.replace(/\n/g, '\r\n'))).toEqual(WELL_FORMED_TREE)
      expect(final(WELL_FORMED.replace(/\n/g, '\r'))).toEqual(WELL_FORMED_TREE)
      expect(parseSummary('Lead.\r\n- One\r\n- Tw')).toEqual({
        lead: [line('Lead.')],
        points: [line('One')],
        tail: '- Tw'
      })
    })
  })

  describe('hostile output', () => {
    const HOSTILE = [
      '<script>alert(1)</script>',
      '- <img src=x onerror=alert(1)>',
      '[link](javascript:alert(1))',
      '* ![img](http://x)',
      '```html',
      '<b>code</b>',
      '```',
      '# heading',
      '## Summary',
      'Tom &amp; Jerry &lt;3',
      '- **[bold link](javascript:void(0))**'
    ].join('\n')

    it('shows every tag, link, image, fence, heading and entity as literal text', () => {
      const tree = final(HOSTILE)
      expect(tree.lead).toEqual([
        line('<script>alert(1)</script>'),
        line('[link](javascript:alert(1))'),
        line('```html'),
        line('<b>code</b>'),
        line('```'),
        line('# heading'),
        line('## Summary'),
        line('Tom &amp; Jerry &lt;3')
      ])
      expect(tree.points).toEqual([
        line('<img src=x onerror=alert(1)>'),
        line('![img](http://x)'),
        [bold('[bold link](javascript:void(0))')]
      ])
      expectInert(tree, HOSTILE)
    })

    it('never throws or yields markup at any cut of hostile output', () => {
      for (let i = 0; i <= HOSTILE.length; i++) {
        expectInert(parseSummary(HOSTILE.slice(0, i)), HOSTILE)
        expectInert(final(HOSTILE.slice(0, i)), HOSTILE)
      }
    })
  })

  describe('edge input', () => {
    const EMPTY: SummaryTree = { lead: [], points: [], tail: '' }

    it('gives an empty tree for empty and whitespace-only text', () => {
      expect(final('')).toEqual(EMPTY)
      expect(parseSummary('')).toEqual(EMPTY)
      expect(final(' \n\t\n  \r\n ')).toEqual(EMPTY)
    })

    it('treats non-string input as empty', () => {
      for (const value of [undefined, null, 42, {}, ['- a']]) {
        expect(final(value as unknown as string)).toEqual(EMPTY)
        expect(parseSummary(value as unknown as string)).toEqual(EMPTY)
      }
    })

    it('parses a 1 MB single line quickly', () => {
      const huge = '- ' + 'word **bold** <i>x</i> ** '.repeat(40_000)
      expect(huge.length).toBeGreaterThan(1_000_000)
      const started = performance.now()
      const tree = final(huge)
      const streaming = parseSummary(huge)
      const elapsed = performance.now() - started
      expect(elapsed).toBeLessThan(500)
      expect(tree.points).toHaveLength(1)
      expect(streaming.tail).toBe(huge)
      expect(tree.points[0].some((part) => part.bold === true)).toBe(true)
    })
  })
})

describe('summaryPlainText', () => {
  it('gives the lead, a blank line, then the points as dashes', () => {
    expect(summaryPlainText(WELL_FORMED_TREE)).toBe(
      [
        'The city council approved a four-year transit plan after a long debate.',
        '',
        '- Bus fares stay flat until 2028.',
        '- Two new tram lines open in the east.',
        '- Funding comes from a parking levy and a state grant.',
        '- Critics say the timeline is too slow.'
      ].join('\n')
    )
  })

  it('separates lead paragraphs with a blank line', () => {
    expect(summaryPlainText(final('One.\nTwo.\n- Point'))).toBe('One.\n\nTwo.\n\n- Point')
  })

  it('gives only the lead when there are no points', () => {
    expect(summaryPlainText(final('One.\nTwo.'))).toBe('One.\n\nTwo.')
  })

  it('gives only the points when there is no lead', () => {
    expect(summaryPlainText(final('- One\n* Two'))).toBe('- One\n- Two')
  })

  it('appends an unfinished tail as a last paragraph, trimmed', () => {
    expect(summaryPlainText(parseSummary('Lead.\n- One\n- Tw  '))).toBe('Lead.\n\n- One\n\n- Tw')
    expect(summaryPlainText(parseSummary('Half a sent'))).toBe('Half a sent')
  })

  it('leaves no trailing whitespace from a bold run', () => {
    expect(summaryPlainText(final('A **b **\n- c **d **'))).toBe('A b\n\n- c d')
  })

  it('gives an empty string for an empty tree', () => {
    expect(summaryPlainText({ lead: [], points: [], tail: '' })).toBe('')
    expect(summaryPlainText(parseSummary('   '))).toBe('')
  })
})
