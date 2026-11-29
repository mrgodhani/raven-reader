export function normalizeText(input: string): string {
  return input.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** True when every word of the query appears in the title, summary or feed name. */
export function matchesQuery(
  article: { title: string; summary: string },
  feedTitle: string,
  query: string
): boolean {
  const words = normalizeText(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = normalizeText(`${article.title} ${article.summary} ${feedTitle}`)
  return words.every((w) => haystack.includes(w))
}
