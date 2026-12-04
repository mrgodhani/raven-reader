// What an API key may look like, checked wherever one enters: the bridge and the service.

export const MIN_KEY_LENGTH = 8
export const MAX_KEY_LENGTH = 1024

/** The trimmed key, or null when it is not a string of 8 to 1,024 characters with no whitespace or control characters. */
export function normalizeKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const key = value.trim()
  if (key.length < MIN_KEY_LENGTH || key.length > MAX_KEY_LENGTH) return null
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  return /[\s\u0000-\u001f\u007f-\u009f]/u.test(key) ? null : key
}
