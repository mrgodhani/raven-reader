// @vitest-environment node
// The bridge contract (spec/SPEC-bridge-capabilities.md, rows 1, 4 and 9): the real exposeBridge,
// registerCapability and broadcaster, joined by an in-memory ipc pair that behaves like Electron's
// (arguments and payloads are structured-cloned; a handler's error reaches the caller wrapped in
// "Error invoking remote method"). Every capability in BRIDGE is driven, so a new one is covered
// as soon as it is declared.
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { NarrationEvent } from '../../shared/ai/narration'
import type { AiJobEvent, AiStatus } from '../../shared/ai/types'
import type { AccountSyncStatus } from '../../shared/sync/types'
import type { RavenApi } from '../../shared/types'
import type { UpdateStatus } from '../../shared/update'
import {
  ai,
  appWindow,
  BRIDGE,
  language,
  narration,
  net,
  opml,
  proxy,
  refresh,
  secrets,
  shell,
  store,
  sync,
  update
} from '../../shared/bridge/capabilities'
import {
  call,
  capability,
  channelOf,
  event,
  type ApiOf,
  type Capability
} from '../../shared/bridge/declare'
import { exposeBridge, type RendererIpcLike } from '../../shared/bridge/expose'
import { createAiHandlers } from '../ai/ipc'
import type { AiJobs } from '../ai/jobs'
import type { NarrationService } from '../ai/narration/service'
import { createNarrationHandlers, plainNarrationEvent } from '../ai/narrationIpc'
import type { AiService } from '../ai/service'
import { createLanguageHandlers } from '../languageIpc'
import { createNetHandlers } from '../netIpc'
import { createOpmlHandlers } from '../opmlIpc'
import { createSecretsHandlers } from '../secretsIpc'
import { createShellHandlers } from '../shellIpc'
import { createStoreHandlers } from '../storeIpc'
import { createSyncHandlers } from '../sync/ipc'
import type { SyncService } from '../sync/service'
import { createWindowHandlers } from '../windowIpc'
import { broadcaster } from './broadcast'
import { registerCapability, type IpcLike } from './register'
import { guardIpc } from './trust'

type Listener = (event: unknown, ...args: unknown[]) => void
type MainHandler = (event: unknown, ...args: unknown[]) => unknown

interface FakeWindow {
  readonly webContents: { readonly id: number; send(channel: string, payload: unknown): void }
  readonly ipc: RendererIpcLike
  /** The listeners currently attached in this window's renderer, per channel. */
  listenerCount(channel: string): number
}

/** One main process (`ipcMain.handle`) and any number of windows, each with its own renderer. */
function fakeElectron(): { ipcMain: IpcLike; window(): FakeWindow; channels(): string[] } {
  const handlers = new Map<string, MainHandler>()
  let nextId = 1
  return {
    ipcMain: {
      handle(channel, listener) {
        // Electron refuses a second handler on one channel, so a collision fails loudly here too.
        if (handlers.has(channel)) {
          throw new Error(`Attempted to register a second handler for '${channel}'`)
        }
        handlers.set(channel, listener)
      }
    },
    channels: () => [...handlers.keys()],
    window() {
      const listeners = new Map<string, Listener[]>()
      const webContents = {
        id: nextId++,
        send(channel: string, payload: unknown) {
          for (const l of [...(listeners.get(channel) ?? [])]) l({}, structuredClone(payload))
        }
      }
      const ipc: RendererIpcLike = {
        async invoke(channel, ...args) {
          const handler = handlers.get(channel)
          if (!handler) throw new Error(`No handler registered for '${channel}'`)
          // Only the error's text crosses the process boundary, with no cause attached.
          return Promise.resolve()
            .then(() => handler({ sender: webContents }, ...structuredClone(args)))
            .then(structuredClone, (error: unknown) => {
              throw new Error(`Error invoking remote method '${channel}': ${String(error)}`)
            })
        },
        on(channel, listener) {
          listeners.set(channel, [...(listeners.get(channel) ?? []), listener])
        },
        removeListener(channel, listener) {
          const list = listeners.get(channel) ?? []
          const at = list.indexOf(listener)
          if (at >= 0) listeners.set(channel, list.toSpliced(at, 1))
        }
      }
      return { webContents, ipc, listenerCount: (ch) => listeners.get(ch)?.length ?? 0 }
    }
  }
}

const caps = (): Capability[] => Object.values(BRIDGE)
const callsOf = (cap: Capability): string[] =>
  Object.keys(cap.members).filter((m) => cap.members[m].kind === 'call')
const eventsOf = (cap: Capability): string[] =>
  Object.keys(cap.members).filter((m) => cap.members[m].kind === 'event')

type AnyFn = (...args: unknown[]) => unknown

/** Registration over a capability chosen at run time, where its handler type can't be named. */
function registerAny(ipc: IpcLike, cap: Capability, handlers: object): void {
  registerCapability(ipc, cap, handlers as never)
}

interface Recorded {
  cap: string
  member: string
  args: unknown[]
}

/** A handler per declared call that records what reached it and answers with where it landed. */
function recording(cap: Capability, log: Recorded[]): Record<string, AnyFn> {
  return Object.fromEntries(
    callsOf(cap).map((member) => [
      member,
      (...args: unknown[]) => {
        log.push({ cap: cap.name, member, args })
        return { from: `${cap.name}.${member}`, args }
      }
    ])
  )
}

/** The exposed surface as plain records, for driving every member generically. */
function exposed(ipc: RendererIpcLike): Record<string, Record<string, AnyFn>> {
  return exposeBridge(ipc, BRIDGE) as unknown as Record<string, Record<string, AnyFn>>
}

function wired(): {
  electron: ReturnType<typeof fakeElectron>
  win: FakeWindow
  api: Record<string, Record<string, AnyFn>>
  log: Recorded[]
} {
  const electron = fakeElectron()
  const log: Recorded[] = []
  for (const cap of caps()) registerAny(electron.ipcMain, cap, recording(cap, log))
  const win = electron.window()
  return { electron, win, api: exposed(win.ipc), log }
}

describe('calls', () => {
  it('registers one handler per declared call, and nothing else', () => {
    const { electron } = wired()
    const expected = caps().flatMap((cap) => callsOf(cap).map((m) => channelOf(cap, m as never)))
    expect(electron.channels().sort()).toEqual(expected.sort())
  })

  it('takes every call to exactly its own handler, with its arguments, and returns the reply', async () => {
    const { api, log } = wired()
    for (const cap of caps()) {
      for (const member of callsOf(cap)) {
        log.length = 0
        // More arguments than any declaration takes: today's handlers ignore the extras.
        const args = [{ value: 1, nested: [true, null] }, 'two', 3]
        const reply = await api[cap.name][member](...args)
        expect(log).toEqual([{ cap: cap.name, member, args }])
        expect(reply).toEqual({ from: `${cap.name}.${member}`, args })
      }
    }
  })

  it('passes no arguments when the caller gives none', async () => {
    const { api, log } = wired()
    await api.update.check()
    expect(log).toEqual([{ cap: 'update', member: 'check', args: [] }])
  })

  it('gives no two calls the same channel across every capability', () => {
    const channels = caps().flatMap((cap) => callsOf(cap).map((m) => channelOf(cap, m as never)))
    expect(new Set(channels).size).toBe(channels.length)
    // Registering them all on one ipcMain (which refuses a repeat) is the same check, end to end.
    expect(() => wired()).not.toThrow()
  })

  it('gives no two events the same channel across every capability', () => {
    const channels = caps().flatMap((cap) => eventsOf(cap).map((m) => channelOf(cap, m as never)))
    expect(new Set(channels).size).toBe(channels.length)
  })

  it('refuses a handler object missing a declared call', () => {
    for (const cap of caps()) {
      for (const member of callsOf(cap)) {
        const { [member]: dropped, ...rest } = recording(cap, [])
        void dropped
        expect(() => registerAny(fakeElectron().ipcMain, cap, rest)).toThrow(member)
      }
    }
  })

  it('refuses a declared call whose handler is not a function', () => {
    for (const cap of caps()) {
      const [member] = callsOf(cap)
      const handlers = { ...recording(cap, []), [member]: 'not a function' }
      expect(() => registerAny(fakeElectron().ipcMain, cap, handlers)).toThrow(member)
    }
  })

  it('refuses a handler the capability does not declare, events included', () => {
    for (const cap of caps()) {
      const extra = { ...recording(cap, []), download: () => {} }
      expect(() => registerAny(fakeElectron().ipcMain, cap, extra)).toThrow('download')
      for (const member of eventsOf(cap)) {
        const asHandler = { ...recording(cap, []), [member]: () => {} }
        expect(() => registerAny(fakeElectron().ipcMain, cap, asHandler)).toThrow(member)
      }
    }
  })

  it('registers nothing when it refuses', () => {
    const electron = fakeElectron()
    const { check, ...rest } = recording(update, [])
    void check
    expect(() => registerAny(electron.ipcMain, update, rest)).toThrow()
    expect(electron.channels()).toEqual([])
  })

  it('exposes only the declared members: no generic way to reach another channel', () => {
    const api = exposed(fakeElectron().window().ipc)
    expect(Object.keys(api).sort()).toEqual(Object.keys(BRIDGE).sort())
    for (const cap of caps()) {
      expect(Object.keys(api[cap.name]).sort()).toEqual(Object.keys(cap.members).sort())
      for (const fn of Object.values(api[cap.name])) expect(typeof fn).toBe('function')
    }
  })

  it('refuses a capability filed under a key other than its own name', () => {
    const ipc = fakeElectron().window().ipc
    // The type refuses it too (see "at type level"); this is the run-time backstop.
    const misfiled = { updates: update } as unknown as { update: typeof update }
    expect(() => exposeBridge(ipc, misfiled)).toThrow(/updates/)
  })
})

describe('a handler that throws', () => {
  const SECRET = 'sk-ant-SECRET'
  const spies: Array<ReturnType<typeof vi.spyOn>> = []

  beforeEach(() => {
    for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
      spies.push(vi.spyOn(console, level).mockImplementation(() => {}))
    }
  })

  afterEach(() => {
    spies.length = 0
  })

  it('rejects at the caller with its own message, and no argument in it or in any log', async () => {
    for (const cap of caps()) {
      for (const member of callsOf(cap)) {
        const electron = fakeElectron()
        const handlers = {
          ...recording(cap, []),
          [member]: () => {
            throw new Error('Invalid x')
          }
        }
        registerAny(electron.ipcMain, cap, handlers)
        const api = exposed(electron.window().ipc)
        const pending = api[cap.name][member](SECRET, { key: SECRET }) as Promise<unknown>
        const rejection = await pending.then(
          () => expect.unreachable(`${cap.name}.${member} resolved`),
          (error: unknown) => error as Error
        )
        expect(rejection.message).toContain('Invalid x')
        expect(rejection.message).not.toContain(SECRET)
        expect(JSON.stringify(rejection, Object.getOwnPropertyNames(rejection))).not.toContain(
          SECRET
        )
      }
    }
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET)
  })

  it('passes the very error object on, so its message text is kept for the caller', () => {
    // `saveErrors.ts` matches `Document too large`: registration adds no wrapper of its own.
    const handlers = new Map<string, MainHandler>()
    const thrown = new Error('Document too large')
    registerCapability({ handle: (ch, l) => void handlers.set(ch, l) }, proxy, {
      setPrefs: () => {
        throw thrown
      }
    })
    expect(() => handlers.get('proxy:setPrefs')!({}, SECRET)).toThrow(thrown)
    let caught: unknown
    try {
      handlers.get('proxy:setPrefs')!({}, SECRET)
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(thrown)
    expect(thrown.message).toBe('Document too large')
  })

  it('passes a rejected promise on unchanged', async () => {
    const handlers = new Map<string, MainHandler>()
    const refused = new Error('refused')
    registerCapability({ handle: (ch, l) => void handlers.set(ch, l) }, proxy, {
      setPrefs: async () => {
        throw refused
      }
    })
    await expect(handlers.get('proxy:setPrefs')!({}, SECRET)).rejects.toBe(refused)
  })

  it('composes with guardIpc: a trusted call reaches the handler, an untrusted one never does', () => {
    const handlers = new Map<string, MainHandler>()
    const setPrefs = vi.fn((prefs: unknown) => Promise.resolve(void prefs))
    const guarded = guardIpc({ handle: (ch, l) => void handlers.set(ch, l) }, (e) => e === 'app')
    registerCapability(guarded, proxy, { setPrefs })
    expect(handlers.get('proxy:setPrefs')!('app', SECRET)).toBeInstanceOf(Promise)
    expect(setPrefs).toHaveBeenCalledWith(SECRET)
    setPrefs.mockClear()
    expect(() => handlers.get('proxy:setPrefs')!('evil', SECRET)).toThrow(/^Refused: /)
    expect(setPrefs).not.toHaveBeenCalled()
  })
})

describe('events', () => {
  function windows(): {
    electron: ReturnType<typeof fakeElectron>
    main: FakeWindow
    other: FakeWindow
    worker: FakeWindow
  } {
    const electron = fakeElectron()
    return {
      electron,
      main: electron.window(),
      other: electron.window(),
      worker: electron.window()
    }
  }

  const payload = { phase: 'idle', nested: { at: '2026-12-13T00:00:00.000Z', list: [1, 2] } }

  it('reaches every subscribed listener with the payload unchanged', () => {
    for (const cap of caps()) {
      for (const member of eventsOf(cap)) {
        const { main } = windows()
        const api = exposed(main.ipc)
        const a = vi.fn()
        const b = vi.fn()
        api[cap.name][member](a)
        api[cap.name][member](b)
        broadcaster(() => [main])(cap, member as never, payload as never)
        expect(a).toHaveBeenCalledExactlyOnceWith(payload)
        expect(b).toHaveBeenCalledExactlyOnceWith(payload)
      }
    }
  })

  it('stops only the unsubscribed listener, and detaches its handler', () => {
    for (const cap of caps()) {
      for (const member of eventsOf(cap)) {
        const { main } = windows()
        const api = exposed(main.ipc)
        const channel = channelOf(cap, member as never)
        const a = vi.fn()
        const b = vi.fn()
        const offA = api[cap.name][member](a) as () => void
        api[cap.name][member](b)
        offA()
        expect(main.listenerCount(channel)).toBe(1)
        broadcaster(() => [main])(cap, member as never, payload as never)
        expect(a).not.toHaveBeenCalled()
        expect(b).toHaveBeenCalledExactlyOnceWith(payload)
      }
    }
  })

  it('gives each subscription its own remover, even for the same listener', () => {
    const { main } = windows()
    const api = exposed(main.ipc)
    const listener = vi.fn()
    const first = api.update.onStatus(listener) as () => void
    const second = api.update.onStatus(listener) as () => void
    first()
    broadcaster(() => [main])(update, 'onStatus', payload as never)
    expect(listener).toHaveBeenCalledOnce()
    second()
    broadcaster(() => [main])(update, 'onStatus', payload as never)
    expect(listener).toHaveBeenCalledOnce()
    expect(main.listenerCount('update:status')).toBe(0)
  })

  it('hands the listener the payload only, never the ipc event', () => {
    const { main } = windows()
    const listener = vi.fn()
    exposed(main.ipc).refresh.onStatus(listener)
    broadcaster(() => [main])(refresh, 'onStatus', payload as never)
    expect(listener.mock.calls[0]).toEqual([payload])
  })

  it('sends to every window it is given and to no other, such as the refresh worker', () => {
    for (const cap of caps()) {
      for (const member of eventsOf(cap)) {
        const { main, other, worker } = windows()
        const heard = [main, other, worker].map((w) => {
          const listener = vi.fn()
          exposed(w.ipc)[cap.name][member](listener)
          return listener
        })
        broadcaster(() => [main, other])(cap, member as never, payload as never)
        expect(heard[0]).toHaveBeenCalledExactlyOnceWith(payload)
        expect(heard[1]).toHaveBeenCalledExactlyOnceWith(payload)
        expect(heard[2]).not.toHaveBeenCalled()
      }
    }
  })

  it('asks for the windows at each send, so a window opened later hears the next one', () => {
    const { main, other } = windows()
    const open = new Set([main])
    const emit = broadcaster(() => open)
    const late = vi.fn()
    exposed(other.ipc).update.onStatus(late)
    emit(update, 'onStatus', payload as never)
    expect(late).not.toHaveBeenCalled()
    open.add(other)
    emit(update, 'onStatus', payload as never)
    expect(late).toHaveBeenCalledExactlyOnceWith(payload)
  })

  it('stops sending to a window once it leaves the targets, as a closed window does', () => {
    const { main, other } = windows()
    const open = new Set([main, other])
    const emit = broadcaster(() => open)
    const gone = vi.fn()
    exposed(other.ipc).update.onStatus(gone)
    emit(update, 'onStatus', payload as never)
    open.delete(other)
    emit(update, 'onStatus', payload as never)
    expect(gone).toHaveBeenCalledOnce()
  })

  it('sends on the event’s channel, not a call’s', () => {
    const send = vi.fn()
    broadcaster(() => [{ webContents: { send } }])(update, 'onStatus', payload as never)
    expect(send).toHaveBeenCalledExactlyOnceWith('update:status', payload)
  })
})

describe('ai, with its real handlers', () => {
  const KEY = 'sk-proj-SECRET-0123456789'
  const STATUS: AiStatus = {
    enabled: true,
    provider: 'openai',
    model: 'gpt-5-mini',
    hasKey: {
      anthropic: false,
      gemini: false,
      openai: true,
      openrouter: false,
      ollama: false,
      'ollama-cloud': false
    },
    keychain: 'ok'
  }

  function wiredAi(): {
    api: ApiOf<typeof ai>
    main: FakeWindow
    service: Record<string, ReturnType<typeof vi.fn>>
    jobs: Record<string, ReturnType<typeof vi.fn>>
  } {
    const service = {
      status: vi.fn(async () => ({ ...STATUS, extra: 'dropped' })),
      saveKey: vi.fn(async () => ({ ok: true, models: [{ id: 'm', name: 'M', key: KEY }] })),
      removeKey: vi.fn(async () => undefined),
      listModels: vi.fn(async () => ({ ok: true, models: [] })),
      test: vi.fn(async () => ({ ok: true, ms: 7 }))
    }
    const jobs = {
      start: vi.fn(() => ({ ok: true, jobId: 'j1' })),
      cancel: vi.fn(),
      cancelAll: vi.fn()
    }
    const electron = fakeElectron()
    registerCapability(
      electron.ipcMain,
      ai,
      createAiHandlers(service as unknown as AiService, jobs as unknown as AiJobs, {
        prefs: () => ({
          enabled: true,
          provider: 'openai',
          models: {},
          ollamaAddress: 'http://127.0.0.1:11434',
          outputLanguage: 'interface',
          narration: { voice: {}, speed: 1 }
        }),
        set: () => {}
      })
    )
    const main = electron.window()
    return { api: exposeBridge(main.ipc, { ai }).ai, main, service, jobs }
  }

  it('answers a call across the bridge with the reply the handler rebuilt', async () => {
    const { api, service, jobs } = wiredAi()
    expect(await api.status()).toStrictEqual(STATUS)
    const saved = await api.saveKey('openai', `  ${KEY}  `)
    expect(saved).toStrictEqual({ ok: true, models: [{ id: 'm', name: 'M' }] })
    expect(JSON.stringify(saved)).not.toContain(KEY)
    expect(service.saveKey).toHaveBeenCalledExactlyOnceWith('openai', KEY)
    expect(await api.start({ kind: 'digest', args: { a: 1 } })).toStrictEqual({
      ok: true,
      jobId: 'j1'
    })
    expect(jobs.start).toHaveBeenCalledExactlyOnceWith({ kind: 'digest', args: { a: 1 } })
    expect(await api.digestLatest({ account: 'local', source: { kind: 'all' } })).toBeNull()
  })

  it('keeps a handler’s refusal: a bad provider is check-failed, and removeKey rejects', async () => {
    const { api, service } = wiredAi()
    const listModels = api.listModels as (provider: unknown) => Promise<unknown>
    expect(await listModels('nope')).toStrictEqual({ ok: false, error: { code: 'check-failed' } })
    const removeKey = api.removeKey as (provider: unknown) => Promise<void>
    await expect(removeKey('nope')).rejects.toThrow('Invalid provider')
    expect(service.removeKey).not.toHaveBeenCalled()
  })

  it('delivers job events on ai:job in the order main sent them', () => {
    const { api, main } = wiredAi()
    const seen: AiJobEvent[] = []
    const stop = api.onJob((event) => seen.push(event))
    const emit = broadcaster(() => [main])
    const events: AiJobEvent[] = [
      { jobId: 'j1', type: 'meta', meta: { n: 1 } },
      { jobId: 'j1', type: 'delta', text: 'a' },
      { jobId: 'j1', type: 'delta', text: 'b' },
      { jobId: 'j1', type: 'done' }
    ]
    for (const event of events) emit(ai, 'onJob', event)
    expect(seen).toEqual(events)
    stop()
    emit(ai, 'onJob', { jobId: 'j1', type: 'done' })
    expect(seen).toHaveLength(events.length)
    expect(main.listenerCount('ai:job')).toBe(0)
  })
})

describe('narration, with its real handlers', () => {
  function wiredNarration(): {
    api: ApiOf<typeof narration>
    main: FakeWindow
    service: Record<string, ReturnType<typeof vi.fn>>
    cache: Record<string, ReturnType<typeof vi.fn>>
  } {
    const service = {
      start: vi.fn(() => ({ ok: true, id: 'n1' })),
      cancel: vi.fn(),
      cancelAll: vi.fn()
    }
    const cache = {
      size: vi.fn(async () => 4096),
      clear: vi.fn(async () => 4096)
    }
    const electron = fakeElectron()
    registerCapability(
      electron.ipcMain,
      narration,
      createNarrationHandlers(service as unknown as NarrationService, cache)
    )
    const main = electron.window()
    return { api: exposeBridge(main.ipc, { narration }).narration, main, service, cache }
  }

  it('starts a narration and answers its id, with the arguments rebuilt', async () => {
    const { api, service } = wiredNarration()
    const args = { articleId: 'a1', text: 'full', extra: 'dropped' } as never
    expect(await api.start(args)).toStrictEqual({ ok: true, id: 'n1' })
    expect(service.start).toHaveBeenCalledExactlyOnceWith({ articleId: 'a1', text: 'full' })
  })

  it('refuses bad arguments as check-failed without starting anything', async () => {
    const { api, service } = wiredNarration()
    const start = api.start as (args: unknown) => Promise<unknown>
    expect(await start({ articleId: 'a1', text: 'nope' })).toStrictEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
    expect(service.start).not.toHaveBeenCalled()
  })

  it('cancels by id, ignoring an id that is not a string', async () => {
    const { api, service } = wiredNarration()
    await api.cancel('n1')
    await (api.cancel as (id: unknown) => Promise<void>)(42)
    expect(service.cancel).toHaveBeenCalledExactlyOnceWith('n1')
  })

  it('measures and clears the cache', async () => {
    const { api, cache } = wiredNarration()
    expect(await api.cacheInfo()).toStrictEqual({ bytes: 4096 })
    expect(await api.clearCache()).toStrictEqual({ freed: 4096 })
    expect(cache.size).toHaveBeenCalledOnce()
    expect(cache.clear).toHaveBeenCalledOnce()
  })

  it('delivers a chunk’s audio as a Uint8Array with the very same bytes', () => {
    const { api, main } = wiredNarration()
    const seen: NarrationEvent[] = []
    const stop = api.onEvent((event) => seen.push(event))
    expect(main.listenerCount('narration:event')).toBe(1)
    const emit = broadcaster(() => [main])
    // A view into a larger buffer, as Node's pooled Buffers are: only the viewed bytes may cross.
    const backing = new Uint8Array(64).map((_, i) => i)
    const audio = Buffer.from(backing.buffer, 8, 16)
    const events: NarrationEvent[] = [
      {
        id: 'n1',
        type: 'meta',
        provider: 'gemini',
        model: 'gemini-3.8-flash-tts',
        voice: 'Kore',
        chunks: 1,
        truncated: false
      },
      { id: 'n1', type: 'chunk', index: 0, audio, seconds: 1.5 },
      { id: 'n1', type: 'done' }
    ]
    for (const event of events) emit(narration, 'onEvent', plainNarrationEvent(event))
    expect(seen.map((e) => e.type)).toStrictEqual(['meta', 'chunk', 'done'])
    const chunk = seen[1] as Extract<NarrationEvent, { type: 'chunk' }>
    expect(chunk.audio).toBeInstanceOf(Uint8Array)
    expect(Object.getPrototypeOf(chunk.audio)).toBe(Uint8Array.prototype)
    expect([...chunk.audio]).toStrictEqual([...backing.slice(8, 24)])
    expect(chunk.audio.byteLength).toBe(16)
    expect(chunk).toMatchObject({ id: 'n1', index: 0, seconds: 1.5 })
    stop()
    emit(narration, 'onEvent', { id: 'n1', type: 'done' })
    expect(seen).toHaveLength(3)
    expect(main.listenerCount('narration:event')).toBe(0)
  })
})

describe('sync, with its real handlers', () => {
  const SECRET = 'hunter2-very-secret'
  const INPUT = { accountId: 'feedbin-m1x2', service: 'feedbin', username: 'me', secret: SECRET }
  const STATUS: AccountSyncStatus = {
    accountId: 'feedbin-m1x2',
    phase: 'failed',
    lastSyncAt: '2026-12-01T10:00:00.000Z',
    error: { code: 'http', status: 502 },
    pending: 3,
    waitingEdits: 2,
    refusedEdits: 1,
    canManage: true
  }

  function wiredSync(verify: unknown = { ok: true }): {
    api: ApiOf<typeof sync>
    main: FakeWindow
    service: Record<string, ReturnType<typeof vi.fn>>
    saved: Map<string, string>
  } {
    const service = {
      verify: vi.fn(async () => verify),
      signedIn: vi.fn(),
      syncNow: vi.fn(async () => undefined),
      // fields the contract doesn't have must not cross the bridge
      status: vi.fn(() => [
        { ...STATUS, extra: 'dropped', error: { code: 'http', status: 502, message: SECRET } },
        { ...STATUS, accountId: 'b', error: { code: 'sync-server', message: SECRET } }
      ])
    }
    const saved = new Map<string, string>()
    const electron = fakeElectron()
    registerCapability(
      electron.ipcMain,
      sync,
      createSyncHandlers({
        service: service as unknown as SyncService,
        secrets: {
          set: async (name, value) => {
            saved.set(name, value)
            return { ok: true }
          }
        },
        binding: { bind: async () => {} },
        accounts: () => [{ id: 'feedbin-m1x2', service: 'feedbin', serverUrl: '', username: 'me' }],
        setAccounts: () => {},
        edits: {
          edit: async (_, changes) => ({
            kind: 'made',
            results: changes.map((_change, i) => ({ state: 'waiting', id: `e${i}` }))
          }),
          retry: async () => ({ kind: 'failed', why: 'needs-answer' }),
          undo: () => ({ ok: false, why: 'busy' }),
          discard: () => ({ ok: true }),
          list: () => []
        }
      })
    )
    const main = electron.window()
    return { api: exposeBridge(main.ipc, { sync }).sync, main, service, saved }
  }

  it('answers a call across the bridge, and keeps the secret out of every reply', async () => {
    const { api, service, saved } = wiredSync()
    const reply = await api.verifyAndSave({ ...INPUT } as never)
    expect(reply).toStrictEqual({ ok: true })
    expect(JSON.stringify(reply)).not.toContain(SECRET)
    expect(saved).toEqual(new Map([['account.feedbin-m1x2', SECRET]]))
    expect(service.verify).toHaveBeenCalledOnce()
    await api.syncNow('feedbin-m1x2')
    expect(service.syncNow).toHaveBeenCalledExactlyOnceWith('feedbin-m1x2')
  })

  it('rebuilds a status, keeping only the code (and the status for http) of an error', async () => {
    const { api } = wiredSync()
    const list = await api.status()
    expect(list).toStrictEqual([
      { ...STATUS },
      { ...STATUS, accountId: 'b', error: { code: 'sync-server' } }
    ])
    expect(JSON.stringify(list)).not.toContain(SECRET)
  })

  it('rebuilds a refused sign-in to its code, never the message', async () => {
    const { api, saved } = wiredSync({
      ok: false,
      error: { code: 'sync-auth', message: SECRET }
    })
    const reply = await api.verifyAndSave({ ...INPUT } as never)
    expect(reply).toStrictEqual({ ok: false, error: { code: 'sync-auth' } })
    expect(JSON.stringify(reply)).not.toContain(SECRET)
    expect(saved.size).toBe(0)
  })

  it('keeps a handler’s refusal: bad input is check-failed, and syncNow rejects', async () => {
    const { api, service, saved } = wiredSync()
    const verify = api.verifyAndSave as (input: unknown) => Promise<unknown>
    const refused = await verify({ accountId: 'x', secret: SECRET })
    expect(refused).toStrictEqual({ ok: false, error: { code: 'check-failed' } })
    expect(JSON.stringify(refused)).not.toContain(SECRET)
    expect(saved.size).toBe(0)
    const syncNow = api.syncNow as (accountId: unknown) => Promise<void>
    const error = await syncNow(42).then(
      () => null,
      (e: Error) => e
    )
    expect(error?.message).toContain('Invalid account')
    expect(error?.message).not.toContain(SECRET)
    expect(service.syncNow).not.toHaveBeenCalled()
  })

  it('carries feed and folder changes, and refuses one of another account', async () => {
    const { api } = wiredSync()
    const id = 'feedbin-m1x2'
    const change = { kind: 'unsubscribe', feedId: `${id}:f:1` } as const
    expect(await api.edit(id, [change])).toStrictEqual({
      kind: 'made',
      results: [{ state: 'waiting', id: 'e0' }]
    })
    expect(await api.edits(id)).toStrictEqual([])
    expect(await api.retryEdit(id, 'e0')).toStrictEqual({ kind: 'failed', why: 'needs-answer' })
    expect(await api.undoEdit(id, 'e0')).toStrictEqual({ ok: false, why: 'busy' })
    expect(await api.discardEdit(id, 'e0')).toStrictEqual({ ok: true })
    const other = { kind: 'unsubscribe', feedId: 'feedbin-b2:f:1' } as const
    await expect(api.edit(id, [other])).rejects.toThrow('Invalid change')
  })

  it('delivers status events on sync:status in order, until the listener is removed', () => {
    const { api, main } = wiredSync()
    const seen: AccountSyncStatus[] = []
    const stop = api.onStatus((status) => seen.push(status))
    const emit = broadcaster(() => [main])
    const events: AccountSyncStatus[] = [
      { ...STATUS, phase: 'syncing', error: null },
      { ...STATUS, phase: 'syncing', pending: 2, error: null },
      { ...STATUS, phase: 'idle', pending: 0, error: null }
    ]
    for (const e of events) emit(sync, 'onStatus', e)
    expect(seen).toEqual(events)
    stop()
    emit(sync, 'onStatus', events[0])
    expect(seen).toHaveLength(events.length)
    expect(main.listenerCount('sync:status')).toBe(0)
  })
})

describe('store, secrets, shell, net, opml, language and window, with their real handlers', () => {
  const VALUE = 'hunter2-very-secret'

  function onePair<C extends Capability>(
    cap: C,
    handlers: object
  ): { api: ApiOf<C>; win: FakeWindow; second(): ApiOf<C> } {
    const electron = fakeElectron()
    registerAny(electron.ipcMain, cap, handlers)
    const win = electron.window()
    const make = (w: FakeWindow): ApiOf<C> =>
      (exposeBridge(w.ipc, { [cap.name]: cap }) as unknown as Record<string, ApiOf<C>>)[cap.name]
    return { api: make(win), win, second: () => make(electron.window()) }
  }

  describe('store', () => {
    function wiredStore(): { api: ApiOf<typeof store>; documents: Map<string, unknown> } {
      const documents = new Map<string, unknown>()
      const { api } = onePair(
        store,
        createStoreHandlers({
          read: async (key) => documents.get(key),
          write: async (key, value) => void documents.set(key, value)
        })
      )
      return { api, documents }
    }

    it('writes a document and reads it back', async () => {
      const { api, documents } = wiredStore()
      await api.write('settings', { theme: 'dark' })
      expect(documents.get('settings')).toEqual({ theme: 'dark' })
      expect(await api.read('settings')).toEqual({ theme: 'dark' })
    })

    it('refuses the secret store’s own file, in both directions', async () => {
      const { api, documents } = wiredStore()
      await expect(api.read('secrets')).rejects.toThrow('Invalid key')
      await expect(api.write('secrets', { x: 1 })).rejects.toThrow('Invalid key')
      expect(documents.size).toBe(0)
    })

    it('keeps the exact “Document too large” message the renderer matches', async () => {
      const { api, documents } = wiredStore()
      const huge = 'x'.repeat(50 * 1024 * 1024 + 1)
      await expect(api.write('library', huge)).rejects.toThrow('Document too large')
      expect(documents.size).toBe(0)
    })
  })

  describe('secrets', () => {
    function wiredSecrets(): {
      api: ApiOf<typeof secrets>
      store: Record<string, ReturnType<typeof vi.fn>>
    } {
      const fake = {
        set: vi.fn(async () => ({ ok: true })),
        has: vi.fn(async () => true),
        delete: vi.fn(async () => undefined)
      }
      const { api } = onePair(secrets, createSecretsHandlers(fake as never))
      return { api, store: fake }
    }

    it('sets, asks and deletes an ordinary name', async () => {
      const { api, store: fake } = wiredSecrets()
      expect(await api.set('proxy.password', VALUE)).toEqual({ ok: true })
      expect(fake.set).toHaveBeenCalledExactlyOnceWith('proxy.password', VALUE)
      expect(await api.has('proxy.password')).toBe(true)
      await api.delete('proxy.password')
      expect(fake.delete).toHaveBeenCalledExactlyOnceWith('proxy.password')
    })

    it('refuses to set an ai. or account. name, and says nothing of the value', async () => {
      const { api, store: fake } = wiredSecrets()
      for (const name of ['ai.openai', 'ai', 'account.feedbin-x', 'account']) {
        const reply = await api.set(name, VALUE)
        expect(reply).toEqual({ ok: false, error: 'invalid-name' })
        expect(JSON.stringify(reply)).not.toContain(VALUE)
      }
      expect(fake.set).not.toHaveBeenCalled()
    })

    it('refuses to delete an ai. name but still deletes an account. one', async () => {
      const { api, store: fake } = wiredSecrets()
      await api.delete('ai.openai')
      expect(fake.delete).not.toHaveBeenCalled()
      await api.delete('account.feedbin-x')
      expect(fake.delete).toHaveBeenCalledExactlyOnceWith('account.feedbin-x')
    })
  })

  describe('shell', () => {
    function wiredShell(platform = 'darwin'): {
      api: ApiOf<typeof shell>
      deps: { openExternal: ReturnType<typeof vi.fn>; popupShare: ReturnType<typeof vi.fn> }
      win: FakeWindow
    } {
      const deps = {
        openExternal: vi.fn(async () => undefined),
        popupShare: vi.fn()
      }
      const { api, win } = onePair(
        shell,
        createShellHandlers({ ...deps, platform: () => platform })
      )
      return { api, deps, win }
    }

    it('opens a safe address and says so', async () => {
      const { api, deps } = wiredShell()
      expect(await api.openExternal('https://site.example/a')).toBe(true)
      expect(deps.openExternal).toHaveBeenCalledExactlyOnceWith('https://site.example/a')
    })

    it('answers false, and opens nothing, for an unsafe or non-string address', async () => {
      const { api, deps } = wiredShell()
      expect(await api.openExternal('file:///etc/passwd')).toBe(false)
      expect(await (api.openExternal as (url: unknown) => Promise<boolean>)(5)).toBe(false)
      expect(deps.openExternal).not.toHaveBeenCalled()
    })

    it('shares over the window that asked, on macOS', async () => {
      const { api, deps, win } = wiredShell()
      expect(await api.share({ title: 'Hello', url: 'https://site.example/a' })).toBe('shared')
      expect(deps.popupShare).toHaveBeenCalledExactlyOnceWith(
        ['Hello'],
        ['https://site.example/a'],
        // The sender is rebuilt on the other side of the structured clone, so compare its id.
        expect.objectContaining({ id: win.webContents.id })
      )
    })

    it('answers unsupported off macOS and for an unsafe address', async () => {
      const linux = wiredShell('linux')
      expect(await linux.api.share({ title: 't', url: 'https://site.example' })).toBe('unsupported')
      const mac = wiredShell()
      expect(await mac.api.share({ title: 't', url: 'javascript:alert(1)' })).toBe('unsupported')
      expect(linux.deps.popupShare).not.toHaveBeenCalled()
      expect(mac.deps.popupShare).not.toHaveBeenCalled()
    })
  })

  describe('net', () => {
    it('clamps the options it passes to the fetcher, and returns its reply', async () => {
      const result = { ok: true, status: 200, url: 'https://a.example', contentType: '', body: 'x' }
      const fetcher = vi.fn(async () => result)
      const { api } = onePair(net, createNetHandlers({ fetchText: fetcher }))
      expect(
        await api.fetchText('https://a.example', { timeoutMs: 999_999, expect: 'page' })
      ).toEqual(result)
      expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://a.example', {
        timeoutMs: 20_000,
        allowPrivate: false,
        expect: 'page'
      })
    })

    it('takes no options at all', async () => {
      const fetcher = vi.fn(async () => ({}) as never)
      const { api } = onePair(net, createNetHandlers({ fetchText: fetcher }))
      await api.fetchText('https://a.example')
      expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://a.example', {
        timeoutMs: 15_000,
        allowPrivate: false,
        expect: 'feed'
      })
    })

    it('answers not-web-address for a non-string address without fetching', async () => {
      const fetcher = vi.fn()
      const { api } = onePair(net, createNetHandlers({ fetchText: fetcher }))
      const reply = await (api.fetchText as (url: unknown) => Promise<unknown>)(42)
      expect(reply).toMatchObject({ ok: false, error: { code: 'not-web-address' } })
      expect(fetcher).not.toHaveBeenCalled()
    })
  })

  describe('opml', () => {
    function wiredOpml(): {
      electron: ReturnType<typeof fakeElectron>
      deps: Record<string, ReturnType<typeof vi.fn>>
    } {
      const deps = {
        windowFor: vi.fn((sender: unknown) => ({ ownedBy: (sender as { id: number }).id })),
        showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['/tmp/in.opml'] })),
        showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: '/tmp/out.opml' })),
        t: vi.fn((key: string) => key),
        downloadsPath: vi.fn(() => '/tmp'),
        readTextFile: vi.fn(async () => ({ ok: true, name: 'in.opml', text: '<opml/>' })),
        writeTextFile: vi.fn(async (path: string) => ({ ok: true, path })),
        showItemInFolder: vi.fn()
      }
      const electron = fakeElectron()
      registerCapability(electron.ipcMain, opml, createOpmlHandlers(deps as never))
      return { electron, deps }
    }
    const apiOf = (w: FakeWindow): ApiOf<typeof opml> => exposeBridge(w.ipc, { opml }).opml

    it('opens a picked file and returns what main read', async () => {
      const { electron, deps } = wiredOpml()
      const win = electron.window()
      expect(await apiOf(win).open()).toEqual({ ok: true, name: 'in.opml', text: '<opml/>' })
      expect(deps.readTextFile).toHaveBeenCalledExactlyOnceWith('/tmp/in.opml')
    })

    it('answers canceled when the dialog is closed', async () => {
      const { electron, deps } = wiredOpml()
      deps.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      deps.showSaveDialog.mockResolvedValueOnce({ canceled: true })
      const api = apiOf(electron.window())
      expect(await api.open()).toEqual({ ok: false, error: 'canceled' })
      expect(await api.save('<opml/>', 'feeds.opml')).toEqual({ ok: false, error: 'canceled' })
      expect(deps.writeTextFile).not.toHaveBeenCalled()
    })

    it('answers unwritable for text that is not a string or is too long, without a dialog', async () => {
      const { electron, deps } = wiredOpml()
      const save = apiOf(electron.window()).save as (
        text: unknown,
        name: unknown
      ) => Promise<unknown>
      expect(await save(5, 'x.opml')).toEqual({ ok: false, error: 'unwritable' })
      expect(await save('x'.repeat(20 * 1024 * 1024 + 1), 'x.opml')).toEqual({
        ok: false,
        error: 'unwritable'
      })
      expect(deps.showSaveDialog).not.toHaveBeenCalled()
    })

    it('reveals the last saved file, even when asked from another window', async () => {
      const { electron, deps } = wiredOpml()
      const first = apiOf(electron.window())
      const other = apiOf(electron.window())
      await other.showSaved()
      expect(deps.showItemInFolder).not.toHaveBeenCalled()
      expect(await first.save('<opml/>', 'feeds.opml')).toEqual({ ok: true, path: '/tmp/out.opml' })
      await other.showSaved()
      expect(deps.showItemInFolder).toHaveBeenCalledExactlyOnceWith('/tmp/out.opml')
    })

    it('attaches each dialog to the window that asked', async () => {
      const { electron, deps } = wiredOpml()
      const a = electron.window()
      const b = electron.window()
      await apiOf(b).open()
      expect(deps.showOpenDialog).toHaveBeenCalledWith(
        { ownedBy: b.webContents.id },
        expect.anything()
      )
      expect(a.webContents.id).not.toBe(b.webContents.id)
    })
  })

  describe('language', () => {
    it('lists the preferred languages, dropping what is not a tag', async () => {
      const { api } = onePair(
        language,
        createLanguageHandlers({ preferred: () => ['fr-CA', '', 'en'] })
      )
      expect(await api.preferred()).toEqual(['fr-CA', 'en'])
    })

    it('tells main a valid language and rejects an invalid one', async () => {
      const onLanguage = vi.fn()
      const { api } = onePair(language, createLanguageHandlers({ preferred: () => [], onLanguage }))
      await api.set('de')
      expect(onLanguage).toHaveBeenCalledExactlyOnceWith('de')
      await expect((api.set as (code: unknown) => Promise<void>)('xx-nope')).rejects.toThrow(
        'Invalid language'
      )
      expect(onLanguage).toHaveBeenCalledOnce()
    })
  })

  describe('window', () => {
    function wiredWindow(platform: NodeJS.Platform): {
      electron: ReturnType<typeof fakeElectron>
      deps: {
        windowFor: ReturnType<typeof vi.fn>
        setTitleBarOverlay: ReturnType<typeof vi.fn>
        log: ReturnType<typeof vi.fn>
      }
    } {
      const electron = fakeElectron()
      const deps = {
        platform,
        windowFor: vi.fn((sender: unknown) => ({ ownedBy: (sender as { id: number }).id })),
        setTitleBarOverlay: vi.fn(),
        log: vi.fn()
      }
      registerCapability(electron.ipcMain, appWindow, createWindowHandlers(deps))
      return { electron, deps }
    }
    const apiOf = (w: FakeWindow): ApiOf<typeof appWindow> =>
      exposeBridge(w.ipc, { window: appWindow }).window

    it('paints the caption buttons of the window that asked, on Windows', async () => {
      const { electron, deps } = wiredWindow('win32')
      const a = electron.window()
      const b = electron.window()
      await apiOf(b).setControlsStyle({ color: '#08090a', ink: '#f4f5f6', height: 52 })
      expect(deps.setTitleBarOverlay).toHaveBeenCalledExactlyOnceWith(
        { ownedBy: b.webContents.id },
        { color: '#08090a', symbolColor: '#f4f5f6', height: 52 }
      )
      expect(a.webContents.id).not.toBe(b.webContents.id)
    })

    it('ignores a refused style without failing the call', async () => {
      const { electron, deps } = wiredWindow('win32')
      const set = apiOf(electron.window()).setControlsStyle as (style: unknown) => Promise<void>
      await expect(set({ color: 'red', ink: '#f4f5f6', height: 52 })).resolves.toBeUndefined()
      expect(deps.setTitleBarOverlay).not.toHaveBeenCalled()
      expect(deps.log).toHaveBeenCalledOnce()
    })

    it.each(['darwin', 'linux'] as const)('does nothing on %s', async (platform) => {
      const { electron, deps } = wiredWindow(platform)
      await apiOf(electron.window()).setControlsStyle({
        color: '#ffffff',
        ink: '#1b1b1f',
        height: 52
      })
      expect(deps.setTitleBarOverlay).not.toHaveBeenCalled()
    })
  })
})

describe('the sender of a call', () => {
  // A stand-in with the same shape as the real OPML capability, so the sender is easy to see.
  const senderOpml = capability('opml', {
    open: call<() => Promise<number>>(),
    save: call<(text: string) => Promise<number>>(),
    showSaved: call<() => Promise<string | null>>()
  })

  function opmlHandlers(): {
    factory: (ctx: { sender: unknown }) => {
      open: () => number
      save: (text: unknown) => number
      showSaved: () => string | null
    }
    built: () => number
  } {
    let lastSaved: string | null = null // lives with the caller, across calls
    let built = 0
    const idOf = (sender: unknown): number => (sender as { id: number }).id
    return {
      built: () => built,
      factory: ({ sender }) => {
        built++
        return {
          open: () => idOf(sender),
          save: (text) => {
            lastSaved = String(text)
            return idOf(sender)
          },
          showSaved: () => lastSaved
        }
      }
    }
  }

  it('is the window that made the call', async () => {
    const electron = fakeElectron()
    registerCapability(electron.ipcMain, senderOpml, opmlHandlers().factory)
    const a = electron.window()
    const b = electron.window()
    const apiA = exposeBridge(a.ipc, { opml: senderOpml })
    const apiB = exposeBridge(b.ipc, { opml: senderOpml })
    expect(await apiA.opml.open()).toBe(a.webContents.id)
    expect(await apiB.opml.open()).toBe(b.webContents.id)
  })

  it('cannot be named by the renderer’s arguments', async () => {
    const electron = fakeElectron()
    registerCapability(electron.ipcMain, senderOpml, opmlHandlers().factory)
    const a = electron.window()
    const spoof = { sender: { id: 999 } }
    const open = exposeBridge(a.ipc, { opml: senderOpml }).opml.open as (
      ...args: unknown[]
    ) => Promise<number>
    expect(await open(spoof)).toBe(a.webContents.id)
    expect(await open({ id: 999 }, spoof)).toBe(a.webContents.id)
  })

  it('keeps the caller’s state from one call to the next', async () => {
    const electron = fakeElectron()
    registerCapability(electron.ipcMain, senderOpml, opmlHandlers().factory)
    const api = exposeBridge(electron.window().ipc, { opml: senderOpml })
    expect(await api.opml.showSaved()).toBeNull()
    await api.opml.save('feeds.opml')
    expect(await api.opml.showSaved()).toBe('feeds.opml')
  })

  it('builds the handlers once per call, and once at registration to check them', async () => {
    const electron = fakeElectron()
    const h = opmlHandlers()
    registerCapability(electron.ipcMain, senderOpml, h.factory)
    expect(h.built()).toBe(1)
    const api = exposeBridge(electron.window().ipc, { opml: senderOpml })
    await api.opml.open()
    await api.opml.showSaved()
    expect(h.built()).toBe(3)
  })

  it('refuses a factory whose handlers miss or add a call, at registration', () => {
    const missing = (): Record<string, AnyFn> => ({ open: () => 1, save: () => 1 })
    expect(() => registerAny(fakeElectron().ipcMain, senderOpml, missing)).toThrow('showSaved')
    const extra = (): Record<string, AnyFn> => ({
      open: () => 1,
      save: () => 1,
      showSaved: () => null,
      reveal: () => null
    })
    expect(() => registerAny(fakeElectron().ipcMain, senderOpml, extra)).toThrow('reveal')
  })

  it('is not given to a plain handler object', async () => {
    const handlers = new Map<string, MainHandler>()
    const setPrefs = vi.fn()
    registerCapability({ handle: (ch, l) => void handlers.set(ch, l) }, proxy, { setPrefs })
    await handlers.get('proxy:setPrefs')!({ sender: { id: 1 } }, 'value')
    expect(setPrefs).toHaveBeenCalledExactlyOnceWith('value')
  })
})

// Checked by `npm run typecheck`; the refused calls would throw at run time, so the bodies are
// compiled but never run.
function typeOnly(check: () => void): void {
  void check
}

describe('at type level', () => {
  const STATUS: UpdateStatus = {
    phase: 'idle',
    lastCheckedAt: null,
    current: '1.0.0',
    mode: 'none',
    kind: 'unpackaged'
  }
  const updateHandlers = {
    status: () => STATUS,
    check: async () => {},
    install: () => {},
    setPrefs: (value: unknown) => void value,
    openReleasePage: async () => {}
  }
  const ipcMain: IpcLike = { handle: () => {} }

  it('exposes each capability under its own name with the renderer’s types', () => {
    typeOnly(() => {
      const api = exposeBridge(fakeElectron().window().ipc, BRIDGE)
      expectTypeOf(api).toEqualTypeOf<{
        update: ApiOf<typeof update>
        refresh: ApiOf<typeof refresh>
        proxy: ApiOf<typeof proxy>
        ai: ApiOf<typeof ai>
        narration: ApiOf<typeof narration>
        sync: ApiOf<typeof sync>
        store: ApiOf<typeof store>
        secrets: ApiOf<typeof secrets>
        shell: ApiOf<typeof shell>
        net: ApiOf<typeof net>
        opml: ApiOf<typeof opml>
        language: ApiOf<typeof language>
        window: ApiOf<typeof appWindow>
      }>()
      // The preload spreads this into `api: RavenApi`.
      const slice: Omit<RavenApi, 'platform' | 'library' | 'libraryProblem'> = api
      void slice
      // @ts-expect-error a capability filed under another name
      exposeBridge(fakeElectron().window().ipc, { updates: update })
    })
  })

  it('registers a handler object or a per-call factory, exactly the calls either way', () => {
    typeOnly(() => {
      registerCapability(ipcMain, update, updateHandlers)
      registerCapability(ipcMain, update, (ctx) => {
        expectTypeOf(ctx.sender).toEqualTypeOf<unknown>()
        return updateHandlers
      })
      const { install, ...missing } = updateHandlers
      void install
      // @ts-expect-error install has no handler
      registerCapability(ipcMain, update, missing)
      // @ts-expect-error download is not declared on update
      registerCapability(ipcMain, update, { ...updateHandlers, download: async () => {} })
      // @ts-expect-error onStatus is an event, not a call
      registerCapability(ipcMain, update, { ...updateHandlers, onStatus: () => {} })
      // @ts-expect-error a handler must take unknown and check it
      registerCapability(ipcMain, proxy, { setPrefs: (prefs: { mode: string }) => void prefs })
      // @ts-expect-error the factory form is held to the same check
      registerCapability(ipcMain, update, () => missing)
      // @ts-expect-error and so is an extra handler from a factory
      registerCapability(ipcMain, update, () => ({ ...updateHandlers, download: async () => {} }))
    })
  })

  it('broadcasts only declared events, with their payload type', () => {
    typeOnly(() => {
      const emit = broadcaster(() => [])
      emit(update, 'onStatus', STATUS)
      // @ts-expect-error check is a call, not an event
      emit(update, 'check', STATUS)
      // @ts-expect-error the payload must be an UpdateStatus
      emit(update, 'onStatus', { phase: 'idle' })
      // @ts-expect-error proxy declares no event
      emit(proxy, 'onStatus', STATUS)
      const custom = capability('custom', { onPing: event<number>() })
      emit(custom, 'onPing', 1)
      // @ts-expect-error the payload must be a number
      emit(custom, 'onPing', '1')
    })
  })
})
