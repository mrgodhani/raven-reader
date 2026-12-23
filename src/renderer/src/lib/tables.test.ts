import { describe, expect, it } from 'vitest'
import { decorateTables, readTableHints } from './tables'

const parse = (html: string): HTMLElement =>
  new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body
const decorated = (html: string): HTMLElement => parse(decorateTables(html))

describe('readTableHints', () => {
  it('carries a cell’s alignment from its style or its align attribute', () => {
    const body = parse(
      '<table><tr><th style="text-align: right">Price</th><td align="CENTER">x</td><td>y</td></tr></table>'
    )
    readTableHints(body)
    expect(body.querySelector('th')!.getAttribute('data-align')).toBe('right')
    const cells = body.querySelectorAll('td')
    expect(cells[0].getAttribute('data-align')).toBe('center')
    expect(cells[1].hasAttribute('data-align')).toBe(false)
  })

  it('keeps a hint read earlier, and ignores alignments it doesn’t know', () => {
    const body = parse(
      '<table><tr><td data-align="right">1</td><td style="text-align: justify">2</td></tr></table>'
    )
    readTableHints(body)
    const cells = body.querySelectorAll('td')
    expect(cells[0].getAttribute('data-align')).toBe('right')
    expect(cells[1].hasAttribute('data-align')).toBe(false)
  })
})

describe('decorateTables', () => {
  const data =
    '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'

  it('puts a table with headers in a scroller and marks it as data', () => {
    const body = decorated(`<p>Before</p>${data}<p>After</p>`)
    expect(Array.from(body.children).map((el) => el.className || el.tagName)).toEqual([
      'P',
      'table-scroll data-table',
      'P'
    ])
    expect(body.querySelector('.table-scroll > table th')!.textContent).toBe('A')
  })

  it('marks a grid of text without headers as data', () => {
    const body = decorated(
      '<table><tr><td>Mon</td><td>9:00</td></tr><tr><td>Tue</td><td>10:00</td></tr></table>'
    )
    expect(body.querySelector('.data-table')).not.toBeNull()
  })

  it.each([
    ['one cell', '<table><tr><td>Hello</td></tr></table>'],
    [
      'pictures beside text',
      '<table><tr><td><img src="a.png"></td><td>x</td></tr><tr><td><img src="b.png"></td><td>y</td></tr></table>'
    ],
    ['a presentation role', data.replace('<table>', '<table role="presentation">')],
    [
      'code beside its line numbers',
      '<table><tr><td>1</td><td><pre>a</pre></td></tr><tr><td>2</td><td><pre>b</pre></td></tr></table>'
    ]
  ])('leaves a table used for layout without the data look: %s', (_name, html) => {
    const body = decorated(html)
    expect(body.querySelector('.table-scroll')).not.toBeNull()
    expect(body.querySelector('.data-table')).toBeNull()
  })

  it('finds a data table inside a layout table, and doesn’t mark the layout', () => {
    const body = decorated(`<table><tr><td>${data}</td></tr></table>`)
    expect(body.querySelectorAll('.data-table')).toHaveLength(1)
    expect(body.querySelector('.table-scroll > table .data-table th')!.textContent).toBe('A')
    expect(body.firstElementChild!.className).toBe('table-scroll')
  })

  it('marks cells of running text, which need room to wrap', () => {
    const body = decorated(
      '<table><tr><th>Check</th><th>Size</th></tr><tr><td>No horizontal scroll at any supported width</td><td>16px</td></tr></table>'
    )
    const cells = body.querySelectorAll('td')
    expect(cells[0].className).toBe('cell-long')
    expect(cells[1].className).toBe('')
  })

  it('returns a body without tables as it came', () => {
    const html = '<p>A table, in words</p>'
    expect(decorateTables(html)).toBe(html)
  })
})
