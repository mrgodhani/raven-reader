// Offers, once, to move the app into Applications when macOS started it from somewhere else (the
// mounted dmg, Downloads). An app outside Applications can't replace itself, so it can't update.
// Pure: Electron, the dialogs and the saved decision arrive through the port, as in update/.

export type ConflictType = 'exists' | 'existsAndRunning'

export interface MovePort {
  platform: NodeJS.Platform
  packaged: boolean
  inApplications(): boolean
  /** Whether the reader already chose Don’t Move. */
  declined(): Promise<boolean>
  remember(): Promise<void>
  ask(): Promise<'move' | 'keep'>
  /** Asks whether to replace a copy that is already in Applications and not running. */
  confirmReplace(): boolean
  /**
   * Copies the app and relaunches from the new place. True when the move went ahead, false when it
   * was refused (a declined admin prompt, a declined replacement); throws when it fails.
   */
  move(onConflict: (type: ConflictType) => boolean): boolean
  log(error: unknown): void
}

export type MoveOutcome = 'relaunching' | 'continue'

export async function offerMoveToApplications(port: MovePort): Promise<MoveOutcome> {
  if (port.platform !== 'darwin' || !port.packaged || port.inApplications()) return 'continue'

  try {
    if (await port.declined()) return 'continue'
  } catch (error) {
    // An unreadable decision means asking again, which is the safe side.
    port.log(error)
  }

  if ((await port.ask()) === 'keep') {
    try {
      await port.remember()
    } catch (error) {
      port.log(error)
    }
    return 'continue'
  }

  try {
    const moved = port.move((type) => type === 'exists' && port.confirmReplace())
    return moved ? 'relaunching' : 'continue'
  } catch (error) {
    port.log(error)
    return 'continue'
  }
}
