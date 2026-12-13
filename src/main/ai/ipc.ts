// The `ai:*` handlers. Every argument from the renderer is checked and rebuilt from known fields,
// and every reply is rebuilt too, so only the contract's shapes cross the bridge. No Electron
// imports in the logic: `registerAiIpc` takes anything shaped like ipcMain.
import { parseDigestRequest, type DigestRecord, type DigestRequest } from '../../shared/ai/digest'
import { parseArticleId, type SummaryRecord } from '../../shared/ai/summary'
import {
  isAiProvider,
  type AiModel,
  type AiPrefs,
  type AiProvider,
  type AiResult,
  type AiStatus
} from '../../shared/ai/types'
import { normalizeKey } from '../../shared/ai/key'
import type { AiJobs } from './jobs'
import type { AiService } from './service'

const MAX_KIND_LENGTH = 64
const MAX_JOB_ID_LENGTH = 100
const check = (code: 'check-failed' | 'ai-auth'): { ok: false; error: { code: typeof code } } => ({
  ok: false,
  error: { code }
})

function plainModels(models: readonly AiModel[]): AiModel[] {
  return models.map((m) => {
    const out: AiModel = { id: m.id, name: m.name }
    if (m.contextTokens !== undefined) out.contextTokens = m.contextTokens
    if (m.createdAt !== undefined) out.createdAt = m.createdAt
    return out
  })
}

function plainModelsResult(
  result: AiResult<{ models: AiModel[] }>
): AiResult<{ models: AiModel[] }> {
  return result.ok
    ? { ok: true, models: plainModels(result.models) }
    : { ok: false, error: result.error }
}

function plainDigestRecord(record: DigestRecord): DigestRecord {
  return {
    items: record.items.map((i) => ({
      n: i.n,
      id: i.id,
      feedId: i.feedId,
      title: i.title,
      publishedAt: i.publishedAt,
      read: i.read,
      favourite: i.favourite,
      missing: i.missing
    })),
    sent: record.sent,
    total: record.total,
    language: record.language,
    provider: record.provider,
    model: record.model,
    text: record.text,
    newer: record.newer,
    truncated: record.truncated,
    createdAt: record.createdAt
  }
}

/** The provider and model a job would use: null unless AI is on with a model and that provider's key. */
export function activeModel(status: AiStatus): { provider: AiProvider; model: string } | null {
  const { enabled, provider, model } = status
  if (!enabled || provider === null || !model || !status.hasKey[provider]) return null
  return { provider, model }
}

/** Reads saved briefings for `ai:digestLatest`; main's database, injected so the handlers stay testable. */
export interface DigestLatestReader {
  digestLatest(request: DigestRequest): DigestRecord | null
}

/** Reads a saved summary for `ai:summaryFor`; main's database, injected like the digest reader. */
export interface SummaryForReader {
  (articleId: string): SummaryRecord | null
}

/** The database readers the handlers use; each is optional so a test wires only what it needs. */
export interface AiReaders {
  digestLatest?: DigestLatestReader['digestLatest']
  summaryFor?: SummaryForReader
}

function plainSummaryRecord(r: SummaryRecord): SummaryRecord {
  return {
    articleId: r.articleId,
    output: r.output,
    text: r.text,
    trimmed: r.trimmed,
    truncated: r.truncated,
    provider: r.provider,
    model: r.model,
    language: r.language,
    createdAt: r.createdAt
  }
}

export interface AiHandlers {
  status: AiService['status']
  setPrefs(prefs: unknown): Promise<void>
  saveKey(provider: unknown, key: unknown): Promise<AiResult<{ models: AiModel[] }>>
  removeKey(provider: unknown): Promise<void>
  listModels(provider: unknown): Promise<AiResult<{ models: AiModel[] }>>
  test: AiService['test']
  start(job: unknown): Promise<AiResult<{ jobId: string }>>
  cancel(jobId: unknown): Promise<void>
  digestLatest(request: unknown): Promise<DigestRecord | null>
  summaryFor(articleId: unknown): Promise<SummaryRecord | null>
}

/** Where the handlers read and change the AI preferences: main's settings mirror. */
export interface AiPrefsSource {
  /** The current preferences (`mirror.get('ai')`). */
  prefs(): AiPrefs
  /** Stores what the renderer sent (`mirror.set('ai', value)`), or throws if it's refused. */
  set(value: unknown): void
}

/**
 * What a change to the AI preferences sets off, subscribed to the mirror's `ai` key. Turning AI off
 * stops everything that is running, then the service hears of the change.
 */
export function aiPrefsListener(
  service: Pick<AiService, 'setPrefs'>,
  jobs: Pick<AiJobs, 'cancelAll'>
): (next: AiPrefs, previous: AiPrefs) => void {
  return (next, previous) => {
    if (previous.enabled && !next.enabled) jobs.cancelAll()
    service.setPrefs(next)
  }
}

export function createAiHandlers(
  service: AiService,
  jobs: AiJobs,
  source: AiPrefsSource,
  readers: AiReaders = {}
): AiHandlers {
  return {
    status: async () => {
      const s = await service.status()
      return {
        enabled: s.enabled,
        provider: s.provider,
        model: s.model,
        hasKey: {
          anthropic: s.hasKey.anthropic,
          gemini: s.hasKey.gemini,
          openai: s.hasKey.openai,
          openrouter: s.hasKey.openrouter
        },
        keychain: s.keychain
      }
    },

    async setPrefs(prefs) {
      // The mirror checks it, stores it and tells `aiPrefsListener`.
      source.set(prefs)
    },

    async saveKey(provider, key) {
      if (!isAiProvider(provider)) return check('check-failed')
      const clean = normalizeKey(key)
      // A key of the wrong shape is a key the provider would not accept: it never leaves here.
      if (!clean) return check('ai-auth')
      return plainModelsResult(await service.saveKey(provider, clean))
    },

    async removeKey(provider) {
      if (!isAiProvider(provider)) throw new Error('Invalid provider')
      // Jobs using the key stop before it goes.
      if (source.prefs().provider === provider) jobs.cancelAll()
      await service.removeKey(provider as AiProvider)
    },

    async listModels(provider) {
      if (!isAiProvider(provider)) return check('check-failed')
      return plainModelsResult(await service.listModels(provider))
    },

    test: async () => {
      const result = await service.test()
      return result.ok ? { ok: true, ms: result.ms } : { ok: false, error: result.error }
    },

    async start(job) {
      const o = (typeof job === 'object' && job !== null ? job : {}) as Record<string, unknown>
      if (typeof o.kind !== 'string' || o.kind === '' || o.kind.length > MAX_KIND_LENGTH) {
        return check('check-failed')
      }
      // Arguments go to the kind's own validator, which rebuilds them.
      const started = jobs.start({ kind: o.kind, args: o.args })
      return started.ok ? { ok: true, jobId: started.jobId } : { ok: false, error: started.error }
    },

    async cancel(jobId) {
      if (typeof jobId === 'string' && jobId.length <= MAX_JOB_ID_LENGTH) jobs.cancel(jobId)
    },

    async digestLatest(request) {
      const clean = parseDigestRequest(request)
      if (clean === null || !readers.digestLatest) return null
      try {
        const record = readers.digestLatest(clean)
        return record === null ? null : plainDigestRecord(record)
      } catch {
        // A briefing that can't be read is absent to the reader; the log names no data.
        console.warn('Couldn’t read a saved catch-up briefing')
        return null
      }
    },

    async summaryFor(articleId) {
      const id = parseArticleId(articleId)
      if (id === null || !readers.summaryFor) return null
      try {
        const record = readers.summaryFor(id)
        return record === null ? null : plainSummaryRecord(record)
      } catch {
        // A summary that can't be read is absent to the reader; the log names no article.
        console.warn('Couldn’t read a saved summary')
        return null
      }
    }
  }
}

/** Anything with ipcMain's `handle`, so the binding is testable without Electron. */
export interface IpcLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void
}

export function registerAiIpc(ipc: IpcLike, handlers: AiHandlers): void {
  ipc.handle('ai:status', () => handlers.status())
  ipc.handle('ai:setPrefs', (_e, prefs) => handlers.setPrefs(prefs))
  ipc.handle('ai:saveKey', (_e, provider, key) => handlers.saveKey(provider, key))
  ipc.handle('ai:removeKey', (_e, provider) => handlers.removeKey(provider))
  ipc.handle('ai:listModels', (_e, provider) => handlers.listModels(provider))
  ipc.handle('ai:test', () => handlers.test())
  ipc.handle('ai:start', (_e, job) => handlers.start(job))
  ipc.handle('ai:cancel', (_e, jobId) => handlers.cancel(jobId))
  ipc.handle('ai:digestLatest', (_e, request) => handlers.digestLatest(request))
  ipc.handle('ai:summaryFor', (_e, id) => handlers.summaryFor(id))
}
