import { decodeError, errorMessage } from '@shared/errors'
import type { Translate } from '@shared/i18n/translate'

/**
 * A feed's stored `lastError` as the reader should see it: a code in the interface language,
 * or, for a sentence stored before errors were codes, that sentence as it is.
 */
export function describeStoredError(stored: string | undefined, t: Translate): string {
  if (!stored) return ''
  const error = decodeError(stored)
  return error ? t(errorMessage(error)) : stored
}
