import { describe, expect, it } from 'vitest'
import { normalizeKey } from './key'

describe('normalizeKey', () => {
  it('trims and accepts 8 to 1,024 characters', () => {
    expect(normalizeKey('  sk-12345678  ')).toBe('sk-12345678')
    expect(normalizeKey('a'.repeat(8))).toBe('a'.repeat(8))
    expect(normalizeKey('a'.repeat(1024))).toBe('a'.repeat(1024))
  })

  it('refuses a key that is too short or too long', () => {
    expect(normalizeKey('a'.repeat(7))).toBeNull()
    expect(normalizeKey('a'.repeat(1025))).toBeNull()
    expect(normalizeKey('   short   ')).toBeNull()
  })

  it('refuses whitespace and control characters inside the key', () => {
    for (const bad of [
      'sk-123 45678',
      'sk-123\n45678',
      'sk-123\t45678',
      'sk-123\u000045678',
      'sk-123\u007f45678',
      'sk-123\u008545678'
    ]) {
      expect(normalizeKey(bad)).toBeNull()
    }
  })

  it('refuses anything that is not a string', () => {
    for (const bad of [undefined, null, 12345678, {}, ['sk-12345678']]) {
      expect(normalizeKey(bad)).toBeNull()
    }
  })
})
