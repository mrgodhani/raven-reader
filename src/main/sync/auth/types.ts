// How a sync account's credentials reach a request (SPEC-service-sync, "Strategy: auth"). Only the
// transport calls a strategy; an adapter never sees the secret. A strategy holds its secret in a
// closure, never as a property, so printing or serialising it reveals nothing.
export interface AuthStrategy {
  /** Adds the credentials to one request's headers (lower-case names). */
  apply(headers: Record<string, string>): Promise<void> | void
  /**
   * Called once when the service answers 401 or 403. True means the credentials were renewed
   * (a new session), so the transport retries the request once; false means they can't be.
   */
  onUnauthorized(): Promise<boolean>
}

/** Removes every spelling of one header name, so a strategy's value is the only one sent. */
export function dropHeader(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key]
  }
}
