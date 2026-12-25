// @vitest-environment node
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { DigestRecord, DigestRequest } from '../ai/digest'
import type { SummaryRecord } from '../ai/summary'
import type {
  AiJob,
  AiJobEvent,
  AiModel,
  AiPrefs,
  AiProvider,
  AiResult,
  AiStatus
} from '../ai/types'
import type { CodedError } from '../errors'
import type { LocaleCode } from '../i18n/locales'
import type {
  ManageAnswer,
  ManageChange,
  ManagedEdit,
  ManageReply,
  TakeBackReply
} from '../sync/manage'
import type { AccountSyncStatus, SyncAccountRef, VerifyInput } from '../sync/types'
import type {
  FetchOptions,
  FetchResult,
  OpenFileResult,
  ProxyPrefs,
  RavenApi,
  RefreshPrefs,
  RefreshStatus,
  SaveFileResult,
  SecretResult
} from '../types'
import type { UpdatePrefs, UpdateStatus } from '../update'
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
} from './capabilities'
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
  // Copied verbatim from master's RavenApi['ai'], before ai moved onto the form.
  ai: {
    status(): Promise<AiStatus>
    /** Tells the main process the AI preferences, at startup and whenever the reader changes them. */
    setPrefs(prefs: AiPrefs): Promise<void>
    /** Checks the key with the provider, and keeps it in the keychain only if accepted. */
    saveKey(provider: AiProvider, key: string): Promise<AiResult<{ models: AiModel[] }>>
    removeKey(provider: AiProvider): Promise<void>
    listModels(provider: AiProvider): Promise<AiResult<{ models: AiModel[] }>>
    /** Sends one tiny request to the active provider and model. */
    test(): Promise<AiResult<{ ms: number }>>
    start(job: AiJob): Promise<AiResult<{ jobId: string }>>
    cancel(jobId: string): Promise<void>
    /** The saved Catch-up digest for a source, or null when there is none. */
    digestLatest(request: DigestRequest): Promise<DigestRecord | null>
    /** The saved summary of an article, or null when there is none. */
    summaryFor(articleId: string): Promise<SummaryRecord | null>
    /** Calls back on every job event; returns the way to stop listening. */
    onJob(listener: (event: AiJobEvent) => void): () => void
  }
  // Copied verbatim from master's RavenApi['sync'], before sync moved onto the form.
  sync: {
    /** Checks the credentials with the service and keeps the secret in the keychain only if accepted. */
    verifyAndSave(input: VerifyInput): Promise<{ ok: true } | { ok: false; error: CodedError }>
    syncNow(accountId: string): Promise<void>
    status(): Promise<AccountSyncStatus[]>
    /** Tells the main process which sync accounts exist, at startup and whenever they change. */
    setAccounts(accounts: SyncAccountRef[]): Promise<void>
    edit(accountId: string, changes: ManageChange[]): Promise<ManageReply>
    edits(accountId: string): Promise<ManagedEdit[]>
    undoEdit(accountId: string, id: string): Promise<TakeBackReply>
    retryEdit(accountId: string, id: string, answer?: ManageAnswer): Promise<ManageReply>
    discardEdit(accountId: string, id: string): Promise<TakeBackReply>
    online(): Promise<void>
    /** Calls back on every status change; returns the way to stop listening. */
    onStatus(listener: (status: AccountSyncStatus) => void): () => void
  }
  // Copied verbatim from master's RavenApi, before these moved onto the form. The loose methods
  // are grouped under the capability they became (openExternal, share: shell; fetchText: net;
  // openOpml, saveOpml, showSavedFile: opml; preferredLanguages, setLanguage: language).
  store: {
    read(key: string): Promise<unknown>
    write(key: string, value: unknown): Promise<void>
  }
  secrets: {
    set(name: string, value: string): Promise<SecretResult>
    has(name: string): Promise<boolean>
    delete(name: string): Promise<void>
  }
  shell: {
    openExternal(url: string): Promise<boolean>
    share(payload: { title: string; url: string }): Promise<'shared' | 'unsupported'>
  }
  net: {
    fetchText(url: string, options?: FetchOptions): Promise<FetchResult>
  }
  opml: {
    open(): Promise<OpenFileResult>
    save(text: string, suggestedName: string): Promise<SaveFileResult>
    /** Reveals the file most recently saved by saveOpml in Finder or the file manager. */
    showSaved(): Promise<void>
  }
  language: {
    /** The OS's preferred languages as BCP 47 tags, most preferred first. */
    preferred(): Promise<readonly string[]>
    /** Tells the main process which interface language the reader resolved to. */
    set(code: LocaleCode): Promise<void>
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
    expect(channelOf(ai, 'summaryFor')).toBe('ai:summaryFor')
    expect(channelOf(sync, 'verifyAndSave')).toBe('sync:verifyAndSave')
  })

  it('keeps every sync channel main handles today, the event sharing one with status', () => {
    const calls = Object.keys(sync.members)
      .filter((m) => m !== 'onStatus')
      .map((m) => channelOf(sync, m as keyof typeof sync.members))
    expect(calls.sort()).toEqual(
      [
        'sync:discardEdit',
        'sync:edit',
        'sync:edits',
        'sync:online',
        'sync:retryEdit',
        'sync:setAccounts',
        'sync:status',
        'sync:syncNow',
        'sync:undoEdit',
        'sync:verifyAndSave'
      ].sort()
    )
    expect(channelOf(sync, 'onStatus')).toBe('sync:status')
  })

  it('keeps every ai channel main handles today', () => {
    const calls = Object.keys(ai.members)
      .filter((m) => m !== 'onJob')
      .map((m) => channelOf(ai, m as keyof typeof ai.members))
    expect(calls.sort()).toEqual(
      [
        'ai:cancel',
        'ai:digestLatest',
        'ai:listModels',
        'ai:removeKey',
        'ai:saveKey',
        'ai:setPrefs',
        'ai:start',
        'ai:status',
        'ai:summaryFor',
        'ai:test'
      ].sort()
    )
    expect(channelOf(ai, 'onJob')).toBe('ai:job')
  })

  it('derives the narration channels from its declaration', () => {
    const calls = Object.keys(narration.members)
      .filter((m) => m !== 'onEvent')
      .map((m) => channelOf(narration, m as keyof typeof narration.members))
    expect(calls.sort()).toEqual([
      'narration:cacheInfo',
      'narration:cancel',
      'narration:clearCache',
      'narration:start'
    ])
    expect(channelOf(narration, 'onEvent')).toBe('narration:event')
  })

  it('keeps every channel main handles for store, secrets, shell, net, opml and language', () => {
    const channels = (cap: (typeof BRIDGE)[keyof typeof BRIDGE]): string[] =>
      Object.keys(cap.members)
        .map((m) => channelOf(cap, m as keyof typeof cap.members))
        .sort()
    expect(channels(store)).toEqual(['store:read', 'store:write'])
    expect(channels(secrets)).toEqual(['secrets:delete', 'secrets:has', 'secrets:set'])
    expect(channels(shell)).toEqual(['shell:openExternal', 'shell:share'])
    expect(channels(net)).toEqual(['net:fetchText'])
    expect(channels(opml)).toEqual(['opml:open', 'opml:save', 'opml:showSaved'])
    expect(channels(language)).toEqual(['language:preferred', 'language:set'])
  })

  it('derives the window channel from its declaration', () => {
    expect(Object.keys(appWindow.members)).toEqual(['setControlsStyle'])
    expect(channelOf(appWindow, 'setControlsStyle')).toBe('window:setControlsStyle')
  })

  it('gives the renderer the window style call it sends', () => {
    expectTypeOf<ApiOf<typeof appWindow>['setControlsStyle']>().toEqualTypeOf<
      (style: { color: string; ink: string; height: number }) => Promise<void>
    >()
    expectTypeOf<Same<RavenApi['window'], ApiOf<typeof appWindow>>>().toEqualTypeOf<true>()
  })

  it('keeps the event channels the app already uses', () => {
    expect(channelOf(update, 'onStatus')).toBe('update:status')
    expect(channelOf(refresh, 'onStatus')).toBe('refresh:status')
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
    expect(events.sort()).toEqual([
      'ai:job',
      'narration:event',
      'refresh:status',
      'sync:status',
      'update:status'
    ])
  })

  it('returns the handler object unchanged', () => {
    expect(defineHandlers(update, updateHandlers)).toBe(updateHandlers)
  })
})

describe('the declaration form at type level', () => {
  it('gives the renderer the same update, refresh, proxy, ai and sync it had when written by hand', () => {
    expectTypeOf<Same<ApiOf<typeof update>, HandWritten['update']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof refresh>, HandWritten['refresh']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof proxy>, HandWritten['proxy']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof ai>, HandWritten['ai']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof sync>, HandWritten['sync']>>().toEqualTypeOf<true>()
    // RavenApi now derives from the declarations, so it must agree with them too.
    expectTypeOf<Same<RavenApi['update'], HandWritten['update']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['ai'], HandWritten['ai']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['sync'], HandWritten['sync']>>().toEqualTypeOf<true>()
  })

  it('gives the renderer the same store, secrets, shell, net, opml and language as before', () => {
    expectTypeOf<Same<ApiOf<typeof store>, HandWritten['store']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof secrets>, HandWritten['secrets']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof shell>, HandWritten['shell']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof net>, HandWritten['net']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof opml>, HandWritten['opml']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<ApiOf<typeof language>, HandWritten['language']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['store'], HandWritten['store']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['secrets'], HandWritten['secrets']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['shell'], HandWritten['shell']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['net'], HandWritten['net']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['opml'], HandWritten['opml']>>().toEqualTypeOf<true>()
    expectTypeOf<Same<RavenApi['language'], HandWritten['language']>>().toEqualTypeOf<true>()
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
