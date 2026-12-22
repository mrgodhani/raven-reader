// Pages often send two copies of a picture, one for phones and one for desktops, and hide one with
// CSS. Raven doesn't keep a page's CSS, so both would show.

import { imageIdentity, imageSources } from './leadImage'

/** Text this long between two pictures is something to read, so the second one is there on purpose. */
const PROSE = 80

const textOf = (node: Node | null | undefined): string =>
  (node?.textContent ?? '').replace(/\s+/g, ' ').trim()

const identityOf = (img: Element, base: string): string =>
  imageSources(img)
    .map((source) => imageIdentity(source, base))
    .find(Boolean) ?? ''

// How wide a copy is, as far as its attributes and address say, less what a percentage crop
// (`crop=x,y,width,height`) cuts away.
function sizeOf(img: Element, base: string): number {
  const widths = [
    Number(img.getAttribute('width')),
    ...[...(img.getAttribute('srcset') ?? '').matchAll(/\s(\d+)w\b/g)].map((m) => Number(m[1]))
  ]
  let kept = 1
  for (const source of imageSources(img)) {
    if (!URL.canParse(source, base || undefined)) continue
    const url = new URL(source, base || undefined)
    widths.push(Number(url.searchParams.get('w') ?? url.searchParams.get('width')))
    widths.push(Number(/-(\d{2,4})x\d{2,4}\.[a-z]+$/i.exec(url.pathname)?.[1]))
    const crop = url.searchParams.get('crop')?.split(',').map(Number)
    if (crop?.length === 4 && crop.every((n) => n >= 0 && n <= 100)) {
      kept = (crop[2] * crop[3]) / 10_000
    }
  }
  return Math.max(1, ...widths.filter((w) => w > 0)) * kept
}

const shownAs = (img: Element): Element => img.closest('picture') ?? img

const captionOf = (img: Element): Element | null => {
  const figure = img.closest('figure')
  return figure?.querySelectorAll('img').length === 1 ? figure.querySelector('figcaption') : null
}

function textBetween(a: Element, b: Element): string {
  const range = a.ownerDocument.createRange()
  range.setStartAfter(a)
  range.setEndBefore(b)
  return textOf(range.cloneContents())
}

// Removes a picture and every wrapper that held nothing else.
function removePicture(img: Element, root: Element): void {
  const caption = captionOf(img)
  let el: Element = caption ? (img.closest('figure') ?? shownAs(img)) : shownAs(img)
  for (;;) {
    const parent: Element | null = el.parentElement
    el.remove()
    if (!parent || parent === root) return
    if (textOf(parent) || parent.querySelector('img, video, audio, iframe, svg, table, hr')) return
    el = parent
  }
}

/**
 * Shows a picture once where it comes twice in a row, in place: the largest copy, where the first
 * one was, with the caption either had. Copies with something to read between them, or with
 * captions of their own, are left alone.
 */
export function showPicturesOnce(root: Element, base: string): void {
  let previous: Element | null = null
  for (const img of root.querySelectorAll('img')) {
    const identity = identityOf(img, base)
    if (!previous || !identity || identity !== identityOf(previous, base)) {
      previous = img
      continue
    }
    const captions = [captionOf(previous), captionOf(img)]
    const [first, second] = captions.map(textOf)
    const own = first !== '' && second !== '' && first !== second
    if (own || textBetween(previous, img).length >= PROSE) {
      previous = img
      continue
    }
    const caption = first ? null : captions[1]
    const better = sizeOf(img, base) > sizeOf(previous, base)
    const copy = better ? shownAs(img).cloneNode(true) : null
    removePicture(img, root)
    if (caption) addCaption(previous, caption)
    if (copy) {
      shownAs(previous).replaceWith(copy)
      const el = copy as Element
      previous = el.matches('img') ? el : el.querySelector('img')
    }
  }
}

function addCaption(img: Element, caption: Element): void {
  const shown = shownAs(img)
  let figure = img.closest('figure')
  if (!figure) {
    figure = img.ownerDocument.createElement('figure')
    shown.replaceWith(figure)
    figure.append(shown)
  }
  figure.append(caption)
}
