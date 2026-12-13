// Main's copy of the settings it needs, with one place to change them and one list of who hears
// about it. No Electron imports, so it is tested in plain Node.
import { MAIN_SLICES, type MainMirroredKey, type MainMirroredValues } from './slices'

/** Called after a key changes, with the new value and the one it replaced. */
export type MirrorListener<K extends MainMirroredKey> = (
  next: MainMirroredValues[K],
  previous: MainMirroredValues[K]
) => void

export interface SettingsMirror {
  /** The current value. It is the stored object, not a copy: callers must not change it. */
  get<K extends MainMirroredKey>(key: K): MainMirroredValues[K]
  /**
   * Checks what the renderer sent with the slice's rule and stores the result, then tells the
   * key's listeners in the order they subscribed. A refused value throws the slice's error and
   * changes nothing. A listener that throws doesn't stop the others and the new value stays
   * stored; the first such error is thrown once every listener has been called. A listener must not
   * call `set` itself: a nested set would tell the later listeners out of order.
   */
  set<K extends MainMirroredKey>(key: K, raw: unknown): void
  /**
   * Listens to one key (the listener must not call `set`). Returns the function that stops
   * listening.
   */
  subscribe<K extends MainMirroredKey>(key: K, listener: MirrorListener<K>): () => void
}

export function createSettingsMirror(initial: MainMirroredValues): SettingsMirror {
  const values: MainMirroredValues = { ...initial }
  const listeners = new Map<MainMirroredKey, MirrorListener<never>[]>()

  return {
    get: (key) => values[key],
    set(key, raw) {
      const next = MAIN_SLICES[key].parse(raw)
      const previous = values[key]
      values[key] = next as never
      // a copy, so a listener that stops listening doesn't make the loop skip the next one
      const current = [...(listeners.get(key) ?? [])] as MirrorListener<typeof key>[]
      let failure: { error: unknown } | undefined
      for (const listener of current) {
        try {
          listener(next, previous)
        } catch (error) {
          failure ??= { error }
        }
      }
      if (failure) throw failure.error
    },
    subscribe(key, listener) {
      const list = listeners.get(key) ?? []
      list.push(listener as MirrorListener<never>)
      listeners.set(key, list)
      return () => {
        const at = list.indexOf(listener as MirrorListener<never>)
        if (at >= 0) list.splice(at, 1)
      }
    }
  }
}
