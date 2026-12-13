// @vitest-environment node
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { ProxyPrefs, RavenApi, RefreshPrefs, RefreshStatus } from '../types'
import type { UpdatePrefs, UpdateStatus } from '../update'
import { BRIDGE, proxy, refresh, update } from './capabilities'
import {
  call,
  capability,
  channelOf,
  defineHandlers,
  event,
  type ApiOf,
  type FallbackOf,
  type HandlersOf
} from './declare'

// The type-level cases below are checked by `npm run typecheck` (both tsconfigs include
// src/shared); at run time they only call identity functions.

/** Mutual assignability. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

// A frozen copy of the shapes RavenApi wrote by hand before the declarations, so a declaration
// edit that changes what the renderer sees fails here rather than comparing the type to itself.
interface HandWritten {
  refresh: {
    now(): Promise<void>
    status(): Promise<RefreshStatus>
    onStatus(listener: (status: RefreshStatus) => void): () => void
    setPrefs(prefs: RefreshPrefs): Promise<void>
  }
  proxy: {
    setPrefs(prefs: ProxyPrefs): Promise<void>
  }
  update: {
    status(): Promise<UpdateStatus>
    check(): Promise<void>
    install(): Promise<void>
    setPrefs(prefs: UpdatePrefs): Promise<void>
    openReleasePage(): Promise<void>
    onStatus(listener: (status: UpdateStatus) => void): () => void
  }
}

function accept<T>(value: T): T {
  return value
}

const STATUS: UpdateStatus = {
  phase: 'idle',
  lastCheckedAt: null,
  current: '1.0.0',
  mode: 'none',
  kind: 'unpackaged'
}

// What main writes: every argument arrives as unknown and is checked inside the handler.
const updateHandlers = {
  status: async () => STATUS,
  check: async () => {},
  install: () => {},
  setPrefs: async (prefs: unknown) => {
    void prefs
  },
  openReleasePage: async () => {}
}

describe('the declaration form at run time', () => {
  it('gives calls and events their kind only', () => {
    expect(call<() => Promise<void>>()).toEqual({ kind: 'call' })
    expect(event<string>()).toEqual({ kind: 'event' })
    expect(update.name).toBe('update')
    expect(update.members.onStatus).toEqual({ kind: 'event' })
  })

  it('derives call channels from the capability and member names', () => {
    expect(channelOf(update, 'check')).toBe('update:check')
    expect(channelOf(refresh, 'setPrefs')).toBe('refresh:setPrefs')
    expect(channelOf(proxy, 'setPrefs')).toBe('proxy:setPrefs')
  })

  it('keeps the event channels the app already uses', () => {
    expect(channelOf(update, 'onStatus')).toBe('update:status')
    expect(channelOf(refresh, 'onStatus')).toBe('refresh:status')
    const ai = capability('ai', { onJob: event<unknown>() })
    expect(channelOf(ai, 'onJob')).toBe('ai:job')
  })

  it('refuses an event not named on<Thing>', () => {
    expect(() => capability('x', { status: event<number>() })).toThrow(/status/)
    expect(() => capability('x', { onstatus: event<number>() })).toThrow(/onstatus/)
    expect(() => capability('x', { on: event<number>() })).toThrow()
  })

  it('refuses a call named like an event', () => {
    expect(() => capability('x', { onStatus: call<() => Promise<void>>() })).toThrow(/onStatus/)
  })

  it('refuses a capability name that could split a channel', () => {
    expect(() => capability('a:b', { now: call<() => Promise<void>>() })).toThrow(/a:b/)
  })

  it('refuses a member the capability does not declare', () => {
    expect(() => channelOf(proxy, 'nope' as 'setPrefs')).toThrow(/nope/)
  })

  it('gives every declared call and every declared event its own channel', () => {
    // Calls (renderer to main) and events (main to renderer) travel in opposite directions,
    // so `update:status` may name both a call and an event, as it does today.
    const calls: string[] = []
    const events: string[] = []
    for (const cap of Object.values(BRIDGE)) {
      for (const [member, decl] of Object.entries(cap.members)) {
        const channel = channelOf(cap, member as keyof typeof cap.members)
        ;(decl.kind === 'call' ? calls : events).push(channel)
      }
    }
    expect(new Set(calls).size).toBe(calls.length)
    expect(new Set(events).size).toBe(events.length)
    expect(events.sort()).toEqual(['refresh:status', 'update:status'])
  })

  it('returns the handler object unchanged', () => {
    expect(defineHandlers(update, updateHandlers)).toBe(updateHandlers)
  })
})

describe('the declaration form at type level', () => {
  it('gives the renderer the same update, refresh and proxy it had when written by hand', () => {
    expectTypeOf<Same<ApiOf<typeof update>, HandWritten['update']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof refresh>, HandWritten['refresh']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof proxy>, HandWritten['proxy']>>().toEqualTypeOf<true>()
    // RavenApi now derives from the declarations, so it must agree with them too.
    expectTypeOf<Same<RavenApi['update'], HandWritten['update']>>().toEqualTypeOf<true>()
  })

  it('turns an event into a listener that returns its unsubscribe', () => {
    expectTypeOf<ApiOf<typeof refresh>['onStatus']>().toEqualTypeOf<
      (listener: (payload: RefreshStatus) => void) => () => void
    >()
    expectTypeOf<ApiOf<typeof refresh>['setPrefs']>().toEqualTypeOf<
      (prefs: RefreshPrefs) => Promise<void>
    >()
    const noUnsubscribe = { onStatus: (listener: (s: UpdateStatus) => void) => void listener }
    // @ts-expect-error an event listener must hand back its unsubscribe
    accept<Pick<ApiOf<typeof update>, 'onStatus'>>(noUnsubscribe)
  })

  it('gives handlers exactly the calls, with unknown arguments', () => {
    expectTypeOf<keyof HandlersOf<typeof update>>().toEqualTypeOf<
      'status' | 'check' | 'install' | 'setPrefs' | 'openReleasePage'
    >()
    expectTypeOf<HandlersOf<typeof proxy>['setPrefs']>().parameters.toEqualTypeOf<unknown[]>()
  })

  it('rejects a missing handler', () => {
    const { openReleasePage, ...missing } = updateHandlers
    void openReleasePage
    // @ts-expect-error openReleasePage has no handler
    defineHandlers(update, missing)
    // @ts-expect-error the same check without the helper
    accept<HandlersOf<typeof update>>(missing)
  })

  it('rejects an extra handler', () => {
    const extra = { ...updateHandlers, download: async () => {} }
    // @ts-expect-error download is not declared on update
    defineHandlers(update, extra)
  })

  it('rejects a handler that trusts its argument type', () => {
    const narrowed = { setPrefs: async (prefs: ProxyPrefs) => void prefs }
    // @ts-expect-error a handler must take unknown and check it
    defineHandlers(proxy, narrowed)
    const narrowedUpdate = { ...updateHandlers, setPrefs: (prefs: UpdatePrefs) => void prefs }
    // @ts-expect-error the same for a handler among several
    accept<HandlersOf<typeof update>>(narrowedUpdate)
  })

  it('rejects a handler with the wrong reply', () => {
    const wrongReply = { ...updateHandlers, status: async () => ({ phase: 'idle' }) }
    // @ts-expect-error status must answer a whole UpdateStatus
    defineHandlers(update, wrongReply)
  })

  it('rejects a fallback missing a method', () => {
    const fallback = { setPrefs: async () => {} }
    accept<FallbackOf<typeof proxy>>(fallback)
    const missing = { now: async () => {}, setPrefs: async () => {} }
    // @ts-expect-error refresh's fallback lacks status and onStatus
    accept<FallbackOf<typeof refresh>>(missing)
  })
})
