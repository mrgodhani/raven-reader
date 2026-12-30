// How much a model on the reader's own computer is asked to take in and write. Ollama's default
// context can be small and it trims silently, so Raven asks for a window and fits the input to it.

/** The most context Raven asks a local model for; more costs the reader memory for little gain. */
export const MAX_LOCAL_WINDOW = 16_384
export const LOCAL_SUMMARY_OUTPUT_TOKENS = 2_048
export const LOCAL_DIGEST_OUTPUT_TOKENS = 3_072

/** Room for a model that thinks even when asked not to: its thinking counts as output. */
const THINKING_TOKENS = 2_048
/** For the chat template around the messages, which Raven doesn't see. */
const MARGIN_TOKENS = 256
const BYTES_PER_TOKEN = 3

/** What a model on this computer can take, read before each job. */
export interface LocalFit {
  /** The context to ask for, in tokens. */
  window: number
  /** Whether the model can think before it answers. */
  thinking: boolean
}

export const utf8Length = (text: string): number => new TextEncoder().encode(text).length

/** A cautious token count that holds across scripts: UTF-8 bytes over three. */
export const estimateTokens = (text: string): number =>
  Math.ceil(utf8Length(text) / BYTES_PER_TOKEN)

/** The window for a model with this maximum. An unknown maximum gets Raven's own. */
export const localWindow = (modelMax: number | undefined): number =>
  Math.min(modelMax ?? MAX_LOCAL_WINDOW, MAX_LOCAL_WINDOW)

/** The output to allow, and the bytes of user input that fit beside it. Zero bytes: nothing fits. */
export function localBudget(
  fit: LocalFit,
  system: string,
  outputCap: number
): { maxOutputTokens: number; inputBytes: number } {
  const quarter = Math.floor(fit.window / 4)
  const maxOutputTokens =
    Math.min(quarter, outputCap) + (fit.thinking ? Math.min(quarter, THINKING_TOKENS) : 0)
  const input = fit.window - maxOutputTokens - estimateTokens(system) - MARGIN_TOKENS
  return { maxOutputTokens, inputBytes: Math.max(0, input) * BYTES_PER_TOKEN }
}
