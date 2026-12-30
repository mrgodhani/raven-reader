import { describe, expect, it } from 'vitest'
import {
  LOCAL_DIGEST_OUTPUT_TOKENS as DIGEST,
  LOCAL_SUMMARY_OUTPUT_TOKENS as SUMMARY,
  estimateTokens,
  localBudget,
  localWindow
} from './budget'

describe('estimateTokens', () => {
  it('counts bytes, so scripts with more bytes a letter cost more', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('abcd')).toBe(2)
    expect(estimateTokens('привет')).toBe(4)
    expect(estimateTokens('日本語')).toBe(3)
  })

  it('is above what Ollama counted for a real prompt', () => {
    // Recorded on Ollama 0.30.0 with llama3.2:1b: this text and a three-word system prompt.
    const text = 'The council voted on the new cycle lanes after a long public debate. '.repeat(400)
    expect(estimateTokens(text)).toBeGreaterThan(5629)
  })
})

describe('the window and budgets', () => {
  it('is the model’s own maximum up to 16,384', () => {
    expect([4096, 8192, 16_384, 131_072, undefined].map(localWindow)).toEqual([
      4096, 8192, 16_384, 16_384, 16_384
    ])
  })

  it.each([
    [4096, false, SUMMARY, 1024],
    [4096, true, SUMMARY, 2048],
    [8192, false, SUMMARY, 2048],
    [8192, false, DIGEST, 2048],
    [16_384, false, SUMMARY, 2048],
    [16_384, true, SUMMARY, 4096],
    [16_384, false, DIGEST, 3072],
    [16_384, true, DIGEST, 5120]
  ])('window %i, thinking %s, cap %i: %i of output', (window, thinking, cap, output) => {
    const system = 'x'.repeat(300)
    const budget = localBudget({ window, thinking }, system, cap)
    expect(budget.maxOutputTokens).toBe(output)
    expect(budget.inputBytes).toBe((window - output - 100 - 256) * 3)
  })

  it('leaves nothing, never less, when the window is too small', () => {
    expect(localBudget({ window: 512, thinking: false }, 'x'.repeat(3000), SUMMARY)).toEqual({
      maxOutputTokens: 128,
      inputBytes: 0
    })
  })
})
