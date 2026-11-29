// Bionic reading: bold the first part of each word so the eye can fixate on it.

const SKIP = new Set(['CODE', 'PRE', 'KBD', 'SAMP', 'SCRIPT', 'STYLE', 'B', 'STRONG'])
const WORD = /\p{L}[\p{L}\p{M}'’]*/gu

/** How many letters of a word of the given length get bolded. */
export function boldLength(letters: number): number {
  if (letters <= 3) return 1
  if (letters === 4) return 2
  return Math.ceil(letters / 2)
}

function letterCount(word: string): number {
  return word.match(/\p{L}/gu)?.length ?? word.length
}

/** Index in `word` after its first `n` letters (skips combining marks and apostrophes). */
function splitIndex(word: string, n: number): number {
  let seen = 0
  for (let i = 0; i < word.length; i++) {
    if (/\p{L}/u.test(word[i])) {
      seen++
      if (seen === n) return i + 1
    }
  }
  return word.length
}

function transformText(doc: Document, text: string): DocumentFragment | null {
  WORD.lastIndex = 0
  if (!WORD.test(text)) return null
  WORD.lastIndex = 0
  const frag = doc.createDocumentFragment()
  let last = 0
  for (const match of text.matchAll(WORD)) {
    const word = match[0]
    const start = match.index ?? 0
    if (start > last) frag.append(text.slice(last, start))
    const cut = splitIndex(word, boldLength(letterCount(word)))
    const b = doc.createElement('b')
    b.className = 'bionic'
    b.textContent = word.slice(0, cut)
    frag.append(b)
    if (cut < word.length) frag.append(word.slice(cut))
    last = start + word.length
  }
  if (last < text.length) frag.append(text.slice(last))
  return frag
}

function walk(doc: Document, node: Node): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const frag = transformText(doc, child.textContent ?? '')
      if (frag) child.replaceWith(frag)
    } else if (child.nodeType === Node.ELEMENT_NODE && !SKIP.has((child as Element).tagName)) {
      walk(doc, child)
    }
  }
}

/** Returns article HTML with bionic emphasis added. Expects already-sanitized HTML. */
export function toBionicHtml(html: string): string {
  if (!html) return ''
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  walk(doc, doc.body)
  return doc.body.innerHTML
}
