// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { keychainUsable } from './keychain'

describe('keychainUsable', () => {
  it('is false whenever the OS cannot encrypt', () => {
    for (const platform of ['darwin', 'linux', 'win32']) {
      expect(keychainUsable({ platform, encryptionAvailable: false })).toBe(false)
    }
  })

  it('is true on macOS when encryption is available, whatever the backend field says', () => {
    expect(keychainUsable({ platform: 'darwin', encryptionAvailable: true })).toBe(true)
    expect(
      keychainUsable({ platform: 'darwin', encryptionAvailable: true, linuxBackend: 'basic_text' })
    ).toBe(true)
  })

  it('is true on Windows when encryption is available', () => {
    expect(keychainUsable({ platform: 'win32', encryptionAvailable: true })).toBe(true)
  })

  it('on Linux refuses the fixed-password basic_text backend', () => {
    expect(
      keychainUsable({ platform: 'linux', encryptionAvailable: true, linuxBackend: 'basic_text' })
    ).toBe(false)
  })

  it('on Linux accepts a real keyring', () => {
    for (const backend of ['gnome_libsecret', 'kwallet5', 'kwallet6', 'kwallet']) {
      expect(
        keychainUsable({ platform: 'linux', encryptionAvailable: true, linuxBackend: backend })
      ).toBe(true)
    }
  })

  it('on Linux with an unknown backend reading is not trusted away: only basic_text is refused', () => {
    expect(keychainUsable({ platform: 'linux', encryptionAvailable: true })).toBe(true)
  })
})
