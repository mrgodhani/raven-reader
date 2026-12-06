// HTTP Basic credentials, applied to every request. The encoded value lives only in this closure.
import { dropHeader, type AuthStrategy } from './types'

export function basicAuth(username: string, secret: string): AuthStrategy {
  const value = `Basic ${Buffer.from(`${username}:${secret}`, 'utf8').toString('base64')}`
  return Object.freeze({
    apply(headers: Record<string, string>): void {
      dropHeader(headers, 'authorization')
      headers.authorization = value
    },
    async onUnauthorized(): Promise<boolean> {
      return false
    },
    toString: (): string => '[AuthStrategy basic]',
    toJSON: (): string => '[AuthStrategy basic]'
  })
}
