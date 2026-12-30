// Where Ollama may be: this computer and nowhere else. Used by the Settings field and again by main,
// which never trusts what it's sent. The stored form is always `http://host:port`.

export const DEFAULT_OLLAMA_ADDRESS = 'http://127.0.0.1:11434'

const DEFAULT_PORT = '11434'
const MAX_LENGTH = 200

/** Whether a URL's hostname names this computer. `localhost` is checked again when it resolves. */
export function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)
  )
}

/** The stored form of an address the reader typed, or null when it isn't one on this computer. */
export function normalizeOllamaAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const typed = value.trim()
  if (typed === '' || typed.length > MAX_LENGTH || /[@?#\\\s]/.test(typed)) return null
  const raw = typed.includes('://') ? typed : `http://${typed}`
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || url.pathname !== '/') return null
  // Ollama's own "every interface" setting: from here, that is this computer.
  const host = url.hostname === '0.0.0.0' ? '127.0.0.1' : url.hostname
  if (!isLoopbackHostname(host)) return null
  // URL drops http's own port, so an explicit :80 is read from what was typed.
  const port = url.port || (/:0*80\/?$/.test(raw) ? '80' : DEFAULT_PORT)
  return port === '0' ? null : `http://${host}:${port}`
}
