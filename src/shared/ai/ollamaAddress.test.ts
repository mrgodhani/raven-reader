import { describe, expect, it } from 'vitest'
import { DEFAULT_OLLAMA_ADDRESS, normalizeOllamaAddress } from './ollamaAddress'

describe('normalizeOllamaAddress', () => {
  it.each([
    ['http://127.0.0.1:11434', 'http://127.0.0.1:11434'],
    ['  127.0.0.1  ', 'http://127.0.0.1:11434'],
    ['localhost', 'http://localhost:11434'],
    ['localhost:8080/', 'http://localhost:8080'],
    ['HTTP://LocalHost:11434', 'http://localhost:11434'],
    ['127.8.9.10:1', 'http://127.8.9.10:1'],
    ['[::1]', 'http://[::1]:11434'],
    ['http://[::1]:5000', 'http://[::1]:5000'],
    ['0.0.0.0:11434', 'http://127.0.0.1:11434'],
    ['http://127.0.0.1:80', 'http://127.0.0.1:80'],
    ['http://[::1]:80/', 'http://[::1]:80'],
    // The short ways to write 127.0.0.1 come out as itself.
    ['127.1', 'http://127.0.0.1:11434']
  ])('accepts %s', (typed, stored) => {
    expect(normalizeOllamaAddress(typed)).toBe(stored)
    expect(normalizeOllamaAddress(stored)).toBe(stored)
  })

  it.each([
    '',
    '   ',
    'https://127.0.0.1:11434',
    'ftp://127.0.0.1',
    'file:///etc/hosts',
    'http://192.168.1.5:11434',
    'http://10.0.0.1',
    'http://example.com',
    'http://127.0.0.1.example.com',
    'http://ollama.localhost',
    'http://localhost.',
    'http://[::]:11434',
    'http://[::ffff:127.0.0.1]',
    'http://user:pw@127.0.0.1',
    'http://@127.0.0.1',
    'http://127.0.0.1@example.com',
    'http://127.0.0.1:11434/v1',
    'http://127.0.0.1?x=1',
    'http://127.0.0.1#x',
    'http:\\\\127.0.0.1',
    'http://127.0.0.1:0',
    'http://127.0.0.1:99999',
    `http://127.0.0.1/${'x'.repeat(300)}`
  ])('refuses %s', (typed) => {
    expect(normalizeOllamaAddress(typed)).toBeNull()
  })

  it('refuses what isn’t text', () => {
    for (const value of [null, undefined, 11434, {}, ['127.0.0.1']])
      expect(normalizeOllamaAddress(value)).toBeNull()
  })

  it('has a default in the stored form', () => {
    expect(normalizeOllamaAddress(DEFAULT_OLLAMA_ADDRESS)).toBe(DEFAULT_OLLAMA_ADDRESS)
  })
})
