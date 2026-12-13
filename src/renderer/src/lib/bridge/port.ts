// The renderer's one way into the main process (spec/SPEC-bridge-capabilities.md). Each
// capability comes from a `setBridge` override, else the preload's `window.api`, else its dev:web
// fallback in `web.ts`. Callers ask `bridge()` when they act, never at module load, so a preview
// or test can swap a capability first.
import { BRIDGE } from '@shared/bridge/capabilities'
import type { ApiOf, Capability } from '@shared/bridge/declare'
import { WEB } from './web'

type Capabilities = typeof BRIDGE
type Name = keyof Capabilities

/** What callers see: a capability with no web fallback may be `null` outside Electron. */
export type Port = {
  [K in Name]: (typeof WEB)[K] extends null ? ApiOf<Capabilities[K]> | null : ApiOf<Capabilities[K]>
}

/** Fakes for any capabilities, as previews and tests pass them to `setBridge`. */
export type Overrides = { [K in Name]?: ApiOf<Capabilities[K]> }

type AnyFn = (...args: unknown[]) => unknown

const overrides = new Map<Name, object>()

/** The preload's bridge, read afresh each time; undefined in a plain browser. */
function realApi(): Partial<Record<Name, object>> | undefined {
  return (window as unknown as { api?: Partial<Record<Name, object>> }).api
}

/**
 * Pinia state is a Proxy, which Electron's IPC can't clone ("An object could not be cloned"),
 * so every argument crosses as JSON data. Every bridge argument is JSON today (dates are ISO
 * strings); `undefined` stays itself, because JSON can't spell it.
 */
function plain(value: unknown): unknown {
  return value === undefined ? value : JSON.parse(JSON.stringify(value))
}

// One wrapper per source object, so `bridge().x` is the same object until its source changes.
const wrapped = new WeakMap<object, object>()

/**
 * Wraps a capability, built from its declaration so no capability is written out by hand. Calls
 * get plain arguments; an event's listener is a function and passes through, with the source's
 * own remover returned. Nothing is caught or logged: a rejection reaches the caller unchanged.
 */
function plainCapability(cap: Capability, source: object): object {
  const cached = wrapped.get(source)
  if (cached) return cached
  const target = source as Record<string, AnyFn>
  // A plain object, not a Proxy: a Proxy would answer `then` and be mistaken for a promise.
  const out: Record<string, AnyFn> = {}
  for (const [member, decl] of Object.entries(cap.members)) {
    out[member] =
      decl.kind === 'event'
        ? (listener) => target[member](listener)
        : // Async, so an argument JSON can't carry (a cycle) rejects like any failed call.
          async (...args) => target[member](...args.map(plain))
  }
  wrapped.set(source, out)
  return out
}

/**
 * Every declared capability. Overrides are wrapped like the real bridge, so a fake sees exactly
 * the plain data main would, and a test catches an argument the real bridge couldn't send.
 */
export function bridge(): Port {
  const api = realApi()
  const port: Partial<Record<Name, object | null>> = {}
  for (const name of Object.keys(BRIDGE) as Name[]) {
    const source = overrides.get(name) ?? api?.[name]
    port[name] = source ? plainCapability(BRIDGE[name], source) : WEB[name]
  }
  return port as Port
}

/** Whether a main process answers this capability; a preview's fake counts as one. */
export function isDesktop(name: Name): boolean {
  return overrides.has(name) || realApi()?.[name] !== undefined
}

/**
 * Swaps the given capabilities until the returned `restore()`, which puts back exactly what each
 * one was before (so nested swaps undone in reverse order end where they began). A second call
 * to the same restore does nothing.
 */
export function setBridge(partial: Overrides): () => void {
  const before = new Map<Name, object | undefined>()
  for (const name of Object.keys(partial) as Name[]) {
    const fake = partial[name]
    if (fake === undefined) continue
    before.set(name, overrides.get(name))
    overrides.set(name, fake)
  }
  let restored = false
  return () => {
    if (restored) return
    restored = true
    for (const [name, previous] of before) {
      if (previous === undefined) overrides.delete(name)
      else overrides.set(name, previous)
    }
  }
}

/** The capabilities swapped right now, for a test that checks nothing outlived its restore. */
export function activeOverrides(): string[] {
  return [...overrides.keys()]
}

/** Clears every override, including ones a preview installed and never restored. Tests only. */
export function resetBridge(): void {
  overrides.clear()
}
