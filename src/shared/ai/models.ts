// The only model knowledge in Raven's code: which family is the fast, low-cost one for each
// provider. Model ids are never hardcoded; this only recognises a family by its name.
import type { AiModel, AiProvider } from './types'

type Family = (id: string) => boolean

const haiku: Family = (id) => /haiku/i.test(id)

const flash: Family = (id) =>
  /(^|[-._/])flash($|[-._])/i.test(id) && !/lite|image|audio|tts|live/i.test(id)

const mini: Family = (id) =>
  /(^|[-._/])mini($|[-._])/i.test(id) && !/audio|realtime|search|tts|transcribe|image/i.test(id)

/** A provider with no row has no family Raven knows, so nothing is suggested. */
const FAMILY: Partial<Record<AiProvider, Family>> = {
  anthropic: haiku,
  gemini: flash,
  openai: mini
}

/** The same families, by the vendor prefix OpenRouter puts on an id (`openai/gpt-5-mini`). */
const VENDOR: Record<string, Family> = {
  anthropic: haiku,
  google: flash,
  openai: mini
}

function familyFor(provider: AiProvider, id: string): boolean {
  if (provider !== 'openrouter') return FAMILY[provider]?.(id) ?? false
  const slash = id.indexOf('/')
  if (slash === -1) return false
  const family = VENDOR[id.slice(0, slash).toLowerCase()]
  return family ? family(id.slice(slash + 1)) : false
}

/** The small numbers in an id (`gemini-2.5-flash` → [2, 5]); long ones are dates. */
function version(id: string): number[] {
  return (id.match(/\d+/g) ?? []).map(Number).filter((n) => n < 100)
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * The newest model in the provider's fast family: newest by creation time when the provider says,
 * else by the version in the name, else the first in the list. Undefined when none matches.
 */
export function suggestModel(provider: AiProvider, models: readonly AiModel[]): string | undefined {
  let best: AiModel | undefined
  for (const model of models) {
    if (!familyFor(provider, model.id)) continue
    if (!best) {
      best = model
      continue
    }
    const bothDated = model.createdAt && best.createdAt
    const order = bothDated
      ? (model.createdAt as string).localeCompare(best.createdAt as string)
      : compareVersions(version(model.id), version(best.id))
    if (order > 0) best = model
  }
  return best?.id
}
