// Google Reader API ClientLogin (SPEC delta sync-miniflux-greader, behaviour 14). The strategy
// signs in lazily with the username and password, sends the session as
// `Authorization: GoogleLogin auth=<session>`, and gives the transport a write token `T` for writes.
// It makes its own calls through the transport's unauthenticated `send`, so they keep the account's
// origin, limits, proxy and abort signal. The password, the session and `T` live only in this
// closure: never a property, never persisted, never in an error.
import { SyncHttpError } from '../transport'
import { dropHeader, type AuthStrategy, type UnauthenticatedSend } from './types'

const LOGIN_PATH = '/accounts/ClientLogin'
const TOKEN_PATH = '/reader/api/0/token'

/** Visible ASCII only, so a value can't break or add a header (or a form field). */
const HEADER_SAFE = /^[\x21-\x7e]+$/

const coded = (code: 'sync-not-found' | 'sync-bad-response'): SyncHttpError =>
  new SyncHttpError({ code })

const isCoded = (error: unknown, code: string): boolean =>
  error instanceof SyncHttpError && error.error.code === code

export function clientLoginAuth(
  username: string,
  secret: string,
  send: UnauthenticatedSend
): AuthStrategy {
  let session: Promise<string> | null = null
  let token: Promise<string> | null = null

  async function signIn(): Promise<string> {
    let body: unknown
    try {
      ;({ body } = await send({
        method: 'POST',
        path: LOGIN_PATH,
        form: { Email: username, Passwd: secret }
      }))
    } catch (error) {
      // Nothing answers at that address: the server isn't a Google Reader API.
      if (
        error instanceof SyncHttpError &&
        error.error.code === 'http' &&
        error.error.status === 404
      )
        throw coded('sync-not-found')
      throw error
    }
    // A 2xx with no Auth line is a login page or a proxy's page, not the API.
    const line = typeof body === 'string' ? /^Auth=(.+?)\r?$/m.exec(body) : null
    if (!line) throw coded('sync-not-found')
    const value = line[1].trim()
    if (!HEADER_SAFE.test(value)) throw coded('sync-bad-response')
    return value
  }

  /** The current session, signing in once however many requests ask at the same time. */
  function currentSession(): Promise<string> {
    if (!session) {
      const attempt = signIn()
      session = attempt
      // A failed sign-in is not kept: the next request tries again.
      attempt.catch(() => {
        if (session === attempt) session = null
      })
    }
    return session
  }

  function newSession(): Promise<string> {
    session = null
    return currentSession()
  }

  async function fetchToken(): Promise<string> {
    const call = async (value: string): Promise<unknown> =>
      (
        await send({
          method: 'GET',
          path: TOKEN_PATH,
          headers: { authorization: `GoogleLogin auth=${value}` }
        })
      ).body
    // A refused sign-in fails here as it is; only the token call's own refusal means the
    // session expired since it was made, and then it signs in again, once.
    const first = await currentSession()
    let body: unknown
    try {
      body = await call(first)
    } catch (error) {
      if (!isCoded(error, 'sync-auth')) throw error
      body = await call(await newSession())
    }
    const value = typeof body === 'string' ? body.trim() : ''
    if (!HEADER_SAFE.test(value)) throw coded('sync-bad-response')
    return value
  }

  return Object.freeze({
    async apply(headers: Record<string, string>): Promise<void> {
      const value = await currentSession()
      dropHeader(headers, 'authorization')
      headers.authorization = `GoogleLogin auth=${value}`
    },
    async writeFields(): Promise<Record<string, string>> {
      if (!token) {
        const attempt = fetchToken()
        token = attempt
        attempt.catch(() => {
          if (token === attempt) token = null
        })
      }
      return { T: await token }
    },
    async onUnauthorized(): Promise<boolean> {
      // A new session; the write token is fetched again when a write next needs it.
      token = null
      await newSession()
      return true
    },
    toString: (): string => '[AuthStrategy client-login]',
    toJSON: (): string => '[AuthStrategy client-login]'
  })
}
