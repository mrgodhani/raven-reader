import { describe, expect, it } from 'vitest'
import { modelLabel, type ModelLists } from './modelLabel'

const lists: ModelLists = {
  anthropic: { models: [] },
  gemini: { models: [{ id: 'g-1', name: 'g-1' }] },
  openai: { models: [{ id: 'gpt-test', name: 'GPT Test' }] },
  openrouter: { models: [] },
  ollama: { models: [] },
  'ollama-cloud': { models: [] }
}

describe('modelLabel', () => {
  it('uses the display name, in the provider’s own direction', () => {
    expect(modelLabel(lists, 'openai', 'gpt-test')).toEqual({ text: 'GPT Test', dir: 'auto' })
  })
  it('falls back to the id, left to right, when the list lacks the model', () => {
    expect(modelLabel(lists, 'anthropic', 'claude-x')).toEqual({ text: 'claude-x', dir: 'ltr' })
  })
  it('uses the id when the name is just the id', () => {
    expect(modelLabel(lists, 'gemini', 'g-1')).toEqual({ text: 'g-1', dir: 'ltr' })
  })
  it('is null without a provider or model', () => {
    expect(modelLabel(lists, null, 'x')).toBeNull()
    expect(modelLabel(lists, 'openai', '')).toBeNull()
    expect(modelLabel(lists, undefined, undefined)).toBeNull()
  })
})
