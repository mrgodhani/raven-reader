/** One step of startup: reads or pushes some state, and resolves when it is in place. */
type Step = () => Promise<void>

export interface StartupSteps {
  /** Reads the saved settings. Everything else depends on the account and language in them. */
  settings: Step
  /** Resolves the interface language and loads its catalog. */
  i18n: Step
  /** Loads folders, feeds and unread counts. */
  library: Step
  /** Tells the main process the refresh schedule and follows its progress. */
  refresh: Step
  /** Tells the main process the proxy choice. */
  proxy: Step
  /** Tells the main process the AI preferences and reads its status. */
  ai: Step
  /** Development only: opens the app in a state from the URL. Runs after `ai`, before `sync`. */
  preview?: Step
  /** Tells the main process which sync accounts exist and follows their progress. */
  sync: Step
  /** Follows application updates. */
  update: Step
  mount: () => void
}

export interface StartupOptions {
  /**
   * Run the steps that the first paint doesn't need after the app is mounted (the default). A
   * development preview turns this off so its state is in place before anything shows.
   */
  backgroundAfterMount?: boolean
}

/**
 * Only the settings, the language and the library are needed to draw the reader, so the app
 * mounts as soon as they are in. The rest only push preferences to the main process or follow
 * its status, and their screens react when they arrive; they start after the mount, together,
 * and a failure in one is logged instead of stopping the others.
 */
export async function runStartup(
  steps: StartupSteps,
  { backgroundAfterMount = true }: StartupOptions = {}
): Promise<void> {
  await steps.settings()
  await Promise.all([steps.i18n(), steps.library()])

  const background = async (): Promise<void> => {
    await Promise.all([run(steps.refresh), run(steps.proxy), run(steps.ai)])
    if (steps.preview) await run(steps.preview)
    await Promise.all([run(steps.sync), run(steps.update)])
  }

  if (backgroundAfterMount) {
    steps.mount()
    void background()
  } else {
    await background()
    steps.mount()
  }
}

async function run(step: Step): Promise<void> {
  try {
    await step()
  } catch (error) {
    console.error('Startup step failed', error)
  }
}
