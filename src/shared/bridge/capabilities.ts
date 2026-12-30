// Every capability the renderer reaches in the main process, declared once
// (spec/SPEC-bridge-capabilities.md). Type-only imports: `types.ts` will import from here.
import type { DigestRecord, DigestRequest } from '../ai/digest'
import type { NarrationArgs, NarrationEvent } from '../ai/narration'
import type { SummaryRecord } from '../ai/summary'
import type {
  AiJob,
  AiJobEvent,
  AiModel,
  AiModelList,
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
  RefreshPrefs,
  RefreshStatus,
  SaveFileResult,
  SecretResult
} from '../types'
import type { UpdatePrefs, UpdateStatus } from '../update'
import { call, capability, event } from './declare'

/**
 * Application updates, owned by the main process; a stub under dev:web, which has none. No call
 * takes an address: the release page is built in main from the version it found.
 */
export const update = capability('update', {
  status: call<() => Promise<UpdateStatus>>(),
  /** Checks now, or joins the check already running. Works with automatic checks off. */
  check: call<() => Promise<void>>(),
  /** Restarts into a downloaded update; ignored unless one is ready. */
  install: call<() => Promise<void>>(),
  /** Tells the main process the update preferences, at startup and whenever they change. */
  setPrefs: call<(prefs: UpdatePrefs) => Promise<void>>(),
  /** Opens the release page of the version on offer, or of the running version. */
  openReleasePage: call<() => Promise<void>>(),
  /** Every status change. */
  onStatus: event<UpdateStatus>()
})

/** Background refresh of the Local library, owned by the main process. */
export const refresh = capability('refresh', {
  /** Refreshes the Local library now, or joins the run already going. */
  now: call<() => Promise<void>>(),
  status: call<() => Promise<RefreshStatus>>(),
  /** Tells the main process the schedule, at startup and whenever the reader changes it. */
  setPrefs: call<(prefs: RefreshPrefs) => Promise<void>>(),
  /** Every change of a run's progress. */
  onStatus: event<RefreshStatus>()
})

/** The proxy main applies to every request. The password never crosses the bridge. */
export const proxy = capability('proxy', {
  /** Tells the main process the choice, at startup and whenever it or its password changes. */
  setPrefs: call<(prefs: ProxyPrefs) => Promise<void>>()
})

/**
 * Bring-your-own-key AI. The main process holds the keys; the renderer can write one only through
 * saveKey, and no reply carries it back.
 */
export const ai = capability('ai', {
  status: call<() => Promise<AiStatus>>(),
  /** Tells the main process the AI preferences, at startup and whenever the reader changes them. */
  setPrefs: call<(prefs: AiPrefs) => Promise<void>>(),
  /** Checks the key with the provider, and keeps it in the keychain only if accepted. */
  saveKey: call<(provider: AiProvider, key: string) => Promise<AiResult<{ models: AiModel[] }>>>(),
  removeKey: call<(provider: AiProvider) => Promise<void>>(),
  listModels: call<(provider: AiProvider) => Promise<AiResult<AiModelList>>>(),
  /** Sends one tiny request to the active provider and model. */
  test: call<() => Promise<AiResult<{ ms: number }>>>(),
  start: call<(job: AiJob) => Promise<AiResult<{ jobId: string }>>>(),
  cancel: call<(jobId: string) => Promise<void>>(),
  /** The saved Catch-up digest for a source, or null when there is none. */
  digestLatest: call<(request: DigestRequest) => Promise<DigestRecord | null>>(),
  /** The saved summary of an article, or null when there is none. */
  summaryFor: call<(articleId: string) => Promise<SummaryRecord | null>>(),
  /** Every job event (channel `ai:job`), in the order main sent them. */
  onJob: event<AiJobEvent>()
})

/**
 * Listen: reads one article aloud with the active provider's speech model, in the main process,
 * which holds the key. Audio comes back as WAV chunks on `onEvent`; no reply or event carries the
 * key or the article's text.
 */
export const narration = capability('narration', {
  /** Starts reading an article aloud (stopping any narration running); events follow the id. */
  start: call<(args: NarrationArgs) => Promise<AiResult<{ id: string }>>>(),
  /** Stops the narration with this id; it sends nothing more. Unknown ids are ignored. */
  cancel: call<(id: string) => Promise<void>>(),
  /** The size of the saved narration audio. */
  cacheInfo: call<() => Promise<{ bytes: number }>>(),
  /** Deletes the saved narration audio and says how much it freed. */
  clearCache: call<() => Promise<{ freed: number }>>(),
  /** Every narration event (channel `narration:event`), in the order main sent them. */
  onEvent: event<NarrationEvent>()
})

/**
 * Account sync, owned by the main process. The secret goes out through verifyAndSave once and
 * never comes back.
 */
export const sync = capability('sync', {
  /**
   * Checks the credentials with the service and keeps the secret in the keychain only if
   * accepted.
   */
  verifyAndSave:
    call<(input: VerifyInput) => Promise<{ ok: true } | { ok: false; error: CodedError }>>(),
  syncNow: call<(accountId: string) => Promise<void>>(),
  status: call<() => Promise<AccountSyncStatus[]>>(),
  /** Tells the main process which sync accounts exist, at startup and whenever they change. */
  setAccounts: call<(accounts: SyncAccountRef[]) => Promise<void>>(),
  /**
   * Changes the account's feeds and folders: all of them are saved, or none. A call made after this
   * one already sees them; the answer comes once each is done, refused or has to wait, which can
   * take a minute. A trial saves nothing: it answers with what would stop the changes from being
   * saved, or with no results.
   */
  edit: call<
    (accountId: string, changes: ManageChange[], isTrial?: boolean) => Promise<ManageReply>
  >(),
  /** The changes that wait, aren't confirmed or were refused, in the order they were made. */
  edits: call<(accountId: string) => Promise<ManagedEdit[]>>(),
  /** Takes back a change that wasn't sent yet. */
  undoEdit: call<(accountId: string, id: string) => Promise<TakeBackReply>>(),
  /** Sends a refused change again, with another answer where the same one can't work. */
  retryEdit: call<(accountId: string, id: string, answer?: ManageAnswer) => Promise<ManageReply>>(),
  /** Forgets a refused change. */
  discardEdit: call<(accountId: string, id: string) => Promise<TakeBackReply>>(),
  /** The window heard that the computer is back online, which main isn't told. */
  online: call<() => Promise<void>>(),
  /** Every status change (channel `sync:status`), in the order main sent them. */
  onStatus: event<AccountSyncStatus>()
})

/** The JSON documents main keeps (settings, notices); not the library, which has its own file. */
export const store = capability('store', {
  read: call<(key: string) => Promise<unknown>>(),
  write: call<(key: string, value: unknown) => Promise<void>>()
})

/**
 * The encrypted secret store. The `ai.` and `account.` names are refused here: they have their own
 * ways in (`ai.saveKey`, `sync.verifyAndSave`).
 */
export const secrets = capability('secrets', {
  set: call<(name: string, value: string) => Promise<SecretResult>>(),
  has: call<(name: string) => Promise<boolean>>(),
  delete: call<(name: string) => Promise<void>>()
})

/** Calls that leave the app for the operating system. */
export const shell = capability('shell', {
  /** Opens a link in the system browser; main refuses anything but a safe web address. */
  openExternal: call<(url: string) => Promise<boolean>>(),
  /** The macOS share menu; `unsupported` elsewhere, and the caller copies the link instead. */
  share: call<(payload: { title: string; url: string }) => Promise<'shared' | 'unsupported'>>()
})

/** GET a page or feed, in the main process (no CORS, no cookies). */
export const net = capability('net', {
  fetchText: call<(url: string, options?: FetchOptions) => Promise<FetchResult>>()
})

/** The OPML file dialogs. */
export const opml = capability('opml', {
  open: call<() => Promise<OpenFileResult>>(),
  save: call<(text: string, suggestedName: string) => Promise<SaveFileResult>>(),
  /** Reveals the file most recently saved by `save` in Finder or the file manager. */
  showSaved: call<() => Promise<void>>()
})

/** The interface language, which main needs for its own dialogs and menus. */
export const language = capability('language', {
  /** The OS's preferred languages as BCP 47 tags, most preferred first. */
  preferred: call<() => Promise<readonly string[]>>(),
  /** Tells the main process which interface language the reader resolved to. */
  set: call<(code: LocaleCode) => Promise<void>>()
})

/**
 * The window's own frame. Named `appWindow` here because a `window` binding would shadow the DOM
 * global wherever it was imported; its capability name, channel and BRIDGE key are `window`.
 */
export const appWindow = capability('window', {
  /**
   * Paints the Windows caption buttons in the header beneath them: its background, its ink and
   * its height. Main checks the style and ignores a bad one; macOS and Linux ignore every call.
   */
  setControlsStyle: call<(style: { color: string; ink: string; height: number }) => Promise<void>>()
})

/** Every declared capability; the rest join as they move onto the form. */
export const BRIDGE = {
  update,
  refresh,
  proxy,
  ai,
  narration,
  sync,
  store,
  secrets,
  shell,
  net,
  opml,
  language,
  window: appWindow
} as const
