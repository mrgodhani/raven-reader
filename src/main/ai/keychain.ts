// Whether the OS keychain can keep an AI key safely. On Linux, Electron's safeStorage can fall
// back to a `basic_text` backend that says encryption is available while using a fixed password;
// that is not safe, so AI keys are refused there. No Electron imports: index.ts supplies the facts.

export function keychainUsable(facts: {
  platform: string
  encryptionAvailable: boolean
  /** `safeStorage.getSelectedStorageBackend()`, which exists on Linux only. */
  linuxBackend?: string
}): boolean {
  if (!facts.encryptionAvailable) return false
  return facts.platform !== 'linux' || facts.linuxBackend !== 'basic_text'
}
