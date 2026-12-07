import type { AiProvider } from '@shared/ai/types'

export interface ModelLabel {
  text: string
  dir: 'auto' | 'ltr'
}

/** The slice of the AI store's model lists a label needs. */
export type ModelLists = Record<AiProvider, { models: ReadonlyArray<{ id: string; name: string }> }>

/**
 * What to show for the model a run used: the provider's display name when the fetched list has one,
 * else the id itself. A display name is the provider's words; an id is a code, always left to right.
 * Null when the run didn't record a model.
 */
export function modelLabel(
  lists: ModelLists,
  provider: AiProvider | null | undefined,
  id: string | null | undefined
): ModelLabel | null {
  if (!provider || !id) return null
  const name = lists[provider]?.models.find((m) => m.id === id)?.name
  return name && name !== id ? { text: name, dir: 'auto' } : { text: id, dir: 'ltr' }
}
