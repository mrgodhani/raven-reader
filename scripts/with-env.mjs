// Runs a package's command with environment variables, on every OS:
//
//   node scripts/with-env.mjs ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run
//
// npm runs scripts through cmd.exe on Windows, which can't read `KEY=value command`. This reads
// the leading KEY=VALUE pairs, finds the command's bin script in node_modules and runs it with
// this Node, so no shell is involved. Electron's own bin (cli.js) passes the environment on to the
// Electron binary, so `ELECTRON_RUN_AS_NODE` reaches it.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const VARIABLE = /^([A-Z_][A-Z0-9_]*)=(.*)$/s

/**
 * @param {string[]} argv the arguments after the script's own path
 * @returns {{ env: Record<string, string>, command: string, args: string[] }}
 */
export function parseCommand(argv) {
  /** @type {Record<string, string>} */
  const env = {}
  let i = 0
  for (; i < argv.length; i++) {
    const match = VARIABLE.exec(argv[i])
    if (!match) break
    env[match[1]] = match[2]
  }
  if (i >= argv.length) throw new Error('with-env: no command to run')
  return { env, command: argv[i], args: argv.slice(i + 1) }
}

/**
 * The bin script a package declares for `name`, relative to the package.
 * @param {{ name: string, bin?: string | Record<string, string> }} pkg
 * @param {string} name
 */
export function binScript(pkg, name) {
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[name]
  if (!bin) throw new Error(`with-env: ${pkg.name} has no bin called ${name}`)
  return bin
}

function main() {
  const { env, command, args } = parseCommand(process.argv.slice(2))
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const packageDir = join(root, 'node_modules', command)
  const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
  const script = join(packageDir, binScript(pkg, command))

  const child = spawn(process.execPath, [script, ...args], {
    stdio: 'inherit',
    env: { ...process.env, ...env }
  })
  child.on('error', (error) => {
    console.error(`with-env: couldn’t start ${command}:`, error)
    process.exit(1)
  })
  child.on('exit', (code, signal) => {
    if (signal) console.error(`with-env: ${command} stopped by ${signal}`)
    process.exit(code ?? 1)
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
