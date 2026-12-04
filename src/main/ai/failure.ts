// An AI call that can't start or can't finish, as a code. Never carries a message or a header.
import type { CodedError } from '../../shared/errors'

export class AiFailure extends Error {
  readonly error: CodedError
  constructor(error: CodedError) {
    super(error.code)
    this.name = 'AiFailure'
    this.error = error
  }
}

/** The code for anything thrown by the AI layer; an unknown throw is a plain `check-failed`. */
export function codedErrorOf(error: unknown): CodedError {
  if (error instanceof AiFailure) return error.error
  const coded = (error as { error?: CodedError } | null)?.error
  if (coded && typeof coded === 'object' && typeof coded.code === 'string') return coded
  return { code: 'check-failed' }
}
