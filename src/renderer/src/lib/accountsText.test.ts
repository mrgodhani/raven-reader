import { describe, expect, it } from 'vitest'
import type { SyncAccount } from '@shared/types'
import { accountLabel, accountSubtitleMessage, listAccounts, localize } from './accounts'

const miniflux = {
  id: 'm1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: 'me'
} as SyncAccount

describe('account text as messages', () => {
  const [local, mini] = listAccounts([miniflux])

  it('returns a message for Local’s subtitle and name, never English', () => {
    expect(accountSubtitleMessage(local)).toEqual({ key: 'shell.accounts.onThisComputer' })
    expect(accountLabel(local)).toEqual({ key: 'shell.accounts.local' })
  })

  it('returns plain data for a sync account: its name and user · host', () => {
    expect(accountLabel(mini)).toBe('Miniflux')
    expect(accountSubtitleMessage(mini)).toBe('me · reader.example.com')
  })

  it('localizes either shape with the translator', () => {
    const t = ((m: { key: string }) => `<${m.key}>`) as never
    expect(localize(t, 'plain')).toBe('plain')
    expect(localize(t, { key: 'shell.accounts.local' })).toBe('<shell.accounts.local>')
  })
})
