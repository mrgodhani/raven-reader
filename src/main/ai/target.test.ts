// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { defaultAiPrefs, type AiPrefs } from '../../shared/ai/types'
import { aiTarget } from './target'

const prefs = (over: Partial<AiPrefs> = {}): AiPrefs => ({
  ...defaultAiPrefs(),
  enabled: true,
  provider: 'openai',
  models: { openai: 'gpt-5-mini', gemini: 'other' },
  ...over
})

describe('aiTarget', () => {
  it('is the chosen provider and its own model', () => {
    expect(aiTarget(prefs())).toEqual({ provider: 'openai', model: 'gpt-5-mini' })
  })

  it('is null when AI is off, or no provider or model is chosen', () => {
    expect(aiTarget(prefs({ enabled: false }))).toBeNull()
    expect(aiTarget(prefs({ provider: null }))).toBeNull()
    expect(aiTarget(prefs({ models: { gemini: 'other' } }))).toBeNull()
    expect(aiTarget(prefs({ models: { openai: '' } }))).toBeNull()
  })
})
