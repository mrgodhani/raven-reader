// Tables in article bodies. A column's alignment lives in inline styles and `align`, which
// Readability and the sanitiser drop, so it is read first and carried on the cell as `data-align`.
// After sanitising, each table goes in a box that scrolls sideways, and the ones that hold data
// (not a newsletter's page layout) are marked, so only those get rules and padding.

const ALIGN_SHAPE = /^(?:left|center|right)$/

/** Text longer than this wraps, so its column needs a least width to wrap in. */
const LONG_CELL = 24

/** What a cell of data doesn't hold. A table of these without headers is there for layout. */
const LAYOUT_CONTENT = 'table, img, picture, video, audio, pre, h1, h2, h3, h4, h5, h6'

/** Whether `value` is an alignment Raven writes on a cell. */
export function isCellAlign(value: string): boolean {
  return ALIGN_SHAPE.test(value)
}

/** Writes `data-align` on each table cell that sets its own alignment, in place. */
export function readTableHints(root: ParentNode): void {
  for (const cell of root.querySelectorAll<HTMLElement>('th, td')) {
    const align = (cell.style.textAlign || cell.getAttribute('align') || '').trim().toLowerCase()
    if (isCellAlign(align)) cell.setAttribute('data-align', align)
  }
}

function isData(table: HTMLTableElement): boolean {
  if (/^(?:presentation|none)$/i.test(table.getAttribute('role') ?? '')) return false
  const rows = Array.from(table.rows)
  if (table.caption || rows.some((row) => Array.from(row.cells).some((c) => c.tagName === 'TH'))) {
    return true
  }
  const columns = Math.max(0, ...rows.map((row) => row.cells.length))
  return rows.length > 1 && columns > 1 && !table.querySelector(LAYOUT_CONTENT)
}

function markLongCells(table: HTMLTableElement): void {
  for (const row of table.rows) {
    for (const cell of row.cells) {
      const length = (cell.textContent ?? '').trim().replace(/\s+/g, ' ').length
      if (cell.colSpan === 1 && length > LONG_CELL) cell.className = 'cell-long'
    }
  }
}

/**
 * Puts each outermost table of sanitised article HTML in a `.table-scroll` box (made focusable by
 * the reader only when it scrolls), and marks the box of a data table `.data-table`. A data table
 * inside a layout table gets a box of its own. Run it once, before bionic reading.
 */
export function decorateTables(html: string): string {
  if (!/<table[\s>/]/i.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  // In document order, so an outer table is boxed before the tables inside it are looked at.
  for (const table of Array.from(doc.body.querySelectorAll('table'))) {
    if (table.closest('.data-table')) continue
    const data = isData(table)
    if (!data && table.parentElement?.closest('table')) continue
    const box = doc.createElement('div')
    box.className = data ? 'table-scroll data-table' : 'table-scroll'
    table.replaceWith(box)
    box.append(table)
    if (data) markLongCells(table)
  }
  return doc.body.innerHTML
}
