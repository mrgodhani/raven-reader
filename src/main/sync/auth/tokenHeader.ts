// A static token sent in a named header (such as an API token header). The token lives only in
// this closure.
import { dropHeader, type AuthStrategy } from './types'

const TOKEN_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

export function tokenHeaderAuth(headerName: string, secret: string): AuthStrategy {
  if (!TOKEN_NAME.test(headerName)) throw new Error('Invalid auth header name')
  const name = headerName.toLowerCase()
  return Object.freeze({
    apply(headers: Record<string, string>): void {
      dropHeader(headers, name)
      headers[name] = secret
    },
    async onUnauthorized(): Promise<boolean> {
      return false
    },
    toString: (): string => '[AuthStrategy token-header]',
    toJSON: (): string => '[AuthStrategy token-header]'
  })
}
