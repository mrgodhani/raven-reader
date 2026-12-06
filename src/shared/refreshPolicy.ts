// What closing the window means while a refresh schedule is on. Pure, so it is tested without Electron.
import { effectivePrefs } from './refresh'
import type { RefreshPrefs } from './types'

/** Whether a schedule (interval or cron) is set, as opposed to manual only. */
export function scheduleActive(prefs: RefreshPrefs): boolean {
  return effectivePrefs(prefs).prefs.mode !== 'manual'
}

/**
 * Whether Raven should keep running, with a menu-bar item or tray icon, after its last window closes:
 * a schedule is set, the reader left "keep refreshing" on, and there is somewhere to show the icon.
 */
export function shouldKeepRunning(input: { prefs: RefreshPrefs; trayAvailable: boolean }): boolean {
  return scheduleActive(input.prefs) && input.prefs.keepRunning && input.trayAvailable
}

/**
 * What to do when the last window closes. macOS keeps an app running with no window (the Dock icon),
 * as it always has. Elsewhere Raven quits, unless it is staying for the schedule.
 */
export function quitWhenLastWindowCloses(input: {
  platform: string
  prefs: RefreshPrefs
  trayAvailable: boolean
}): boolean {
  if (shouldKeepRunning(input)) return false
  return input.platform !== 'darwin'
}

/**
 * Whether the schedule should be ticking: always while a window is open, and with no window only if
 * the reader asked for that. Manual never ticks.
 */
export function refreshTicking(input: { prefs: RefreshPrefs; windowOpen: boolean }): boolean {
  return scheduleActive(input.prefs) && (input.windowOpen || input.prefs.keepRunning)
}

/**
 * Whether a Linux desktop shows tray icons. GNOME without an extension does not, and an icon nobody
 * can see would leave an invisible process, so there Raven quits as before. Ubuntu's GNOME session
 * ships an indicator host.
 */
export function linuxTraySupported(env: Record<string, string | undefined>): boolean {
  const desktop = (env['XDG_CURRENT_DESKTOP'] ?? '').toUpperCase()
  if (!desktop) return true
  return !(desktop.includes('GNOME') && !desktop.includes('UBUNTU'))
}
