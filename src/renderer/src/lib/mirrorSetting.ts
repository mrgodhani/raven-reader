import { watch } from 'vue'

export interface MirrorSettingOptions<T> {
  /** A label for the log line, e.g. 'proxy settings' gives "Couldn’t send the proxy settings". */
  label: string
  /** What to send; read inside a reactive effect, so it tracks the settings it reads. */
  source: () => T
  /** Sends a plain copy to the main process (or the dev:web stand-in): a promise or nothing. */
  send: (value: T) => Promise<void> | void
  /** Runs after a send that succeeded (AI refreshes its status). */
  after?: () => void | Promise<void>
}

export interface MirroredSetting {
  /** Sends now, whatever the last send was. Rejects if the send fails. */
  push(): Promise<void>
  /** Stops watching. */
  stop(): void
}

/**
 * Keeps the main process's copy of a setting in step with the renderer's: sends once now, then
 * again whenever the serialised value changes. Every send is a deep JSON copy, because Pinia
 * state is a Proxy that Electron's IPC cannot clone. The caller must call `stop()` when it
 * re-inits or is disposed, or the old watcher keeps sending.
 *
 * Automatic sends (the first and the watcher's) log a failure and never throw, so a bridge
 * error cannot become an unhandled rejection. `push()` is the explicit path: it rejects instead,
 * and the caller decides what to do.
 */
export function mirrorSetting<T>(options: MirrorSettingOptions<T>): MirroredSetting {
  const { label, source, send, after } = options

  const serialised = (): string => JSON.stringify(source())

  // A watcher send passes the JSON it compared, so what is sent is exactly that value. Reading the
  // source here otherwise keeps a throw from it a rejection, never a synchronous throw.
  async function sendJson(json?: string): Promise<void> {
    await send(JSON.parse(json ?? serialised()) as T)
    await after?.()
  }

  const quietly = (json?: string): void => {
    sendJson(json).catch((error) => console.error(`Couldn’t send the ${label}`, error))
  }

  quietly()
  const stopWatch = watch(serialised, (json) => quietly(json))

  return { push: () => sendJson(), stop: stopWatch }
}
