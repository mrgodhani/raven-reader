import DOMPurify from 'dompurify'

// Feed HTML is untrusted input from the open web. Everything rendered with v-html passes here first.
export function sanitizeArticleHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      'style',
      'iframe',
      'form',
      'input',
      'button',
      'textarea',
      'select',
      'object',
      'embed'
    ],
    FORBID_ATTR: ['style', 'class', 'id'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#|\/|\.\/|data:image\/)/i
  })
}
