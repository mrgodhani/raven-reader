// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script with no type declarations
import { binScript, parseCommand } from './with-env.mjs'

describe('parseCommand', () => {
  it('splits leading KEY=VALUE pairs from the command and its arguments', () => {
    expect(
      parseCommand(['ELECTRON_RUN_AS_NODE=1', 'electron', 'vitest.mjs', 'run', '--config', 'x.mts'])
    ).toEqual({
      env: { ELECTRON_RUN_AS_NODE: '1' },
      command: 'electron',
      args: ['vitest.mjs', 'run', '--config', 'x.mts']
    })
  })

  it('takes several variables, and a value that holds = or is empty', () => {
    expect(parseCommand(['A=1', 'B=x=y', 'C=', 'vitest', 'run'])).toEqual({
      env: { A: '1', B: 'x=y', C: '' },
      command: 'vitest',
      args: ['run']
    })
  })

  it('treats KEY=VALUE after the command as an argument, not a variable', () => {
    expect(parseCommand(['A=1', 'vitest', 'B=2'])).toEqual({
      env: { A: '1' },
      command: 'vitest',
      args: ['B=2']
    })
  })

  it('runs a command with no variables', () => {
    expect(parseCommand(['vitest'])).toEqual({ env: {}, command: 'vitest', args: [] })
  })

  it.each([[[]], [['A=1']], [['A=1', 'B=2']]])('refuses %j, which names no command', (argv) => {
    expect(() => parseCommand(argv)).toThrow(/no command/)
  })

  it.each(['lower=1', '1A=1', 'A-B=1', '=1'])(
    'treats %j as the command, since it is not a variable name',
    (token) => {
      expect(parseCommand([token]).command).toBe(token)
    }
  )
})

describe('binScript', () => {
  it('reads a bin given as a string', () => {
    expect(binScript({ name: 'vitest', bin: './vitest.mjs' }, 'vitest')).toBe('./vitest.mjs')
  })

  it('reads the named entry of a bin object', () => {
    expect(
      binScript(
        { name: 'electron-vite', bin: { 'electron-vite': 'bin/electron-vite.js' } },
        'electron-vite'
      )
    ).toBe('bin/electron-vite.js')
  })

  it('refuses a package with no bin, or none of that name', () => {
    expect(() => binScript({ name: 'a' }, 'a')).toThrow(/no bin/)
    expect(() => binScript({ name: 'a', bin: { b: 'b.js' } }, 'a')).toThrow(/no bin/)
  })
})
