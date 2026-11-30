import type { Directive } from 'vue'

type Listening = HTMLElement & { __truncTitle?: () => void }

/**
 * `v-trunc-title` on a single-line label that truncates with an ellipsis: on hover the label's
 * text becomes its `title`, but only when the text is actually cut. A label that fits gets
 * no tooltip, and a stale one is removed.
 */
export const truncTitle: Directive<HTMLElement, void> = {
  mounted(el: Listening) {
    const onEnter = (): void => {
      if (el.scrollWidth > el.clientWidth) el.title = el.textContent?.trim() ?? ''
      else el.removeAttribute('title')
    }
    el.__truncTitle = onEnter
    el.addEventListener('mouseenter', onEnter)
  },
  unmounted(el: Listening) {
    if (el.__truncTitle) el.removeEventListener('mouseenter', el.__truncTitle)
    delete el.__truncTitle
  }
}
