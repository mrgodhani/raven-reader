# Dev preview state

Moved out of `CLAUDE.md`, which keeps the rules most tasks need. Sections named in bold (**Persistence**, **Connections**, …) are in the files listed there.

**Dev preview state.** `src/renderer/src/dev/preview.ts` (development builds only) opens the app in a given state from URL parameters, for screenshots and review. Examples:

- `?theme=dark&select=<articleId>&bionic=1`
- `?select=<articleId>&focus=1&width=fluid` (`width=fixed|fluid` sets the article width and saves it, like `?theme=`; `focus=1` opens the `select=` article in Focus with the sidebar and list hidden, needs `select=`, and does nothing with `view=settings`)
- `?select=<articleId>&full=loading|shown|same|error` (Full article: under way, a fixture of full text, the note that the page has no more text than the feed, or a failure; `&fullerror=<code>` picks the error, default `no-article`)
- `?view=settings&section=import&opml=demo&opmlstart=1&fetchdelay=8000`
- `?accounts=demo&account=miniflux-demo&menu=accounts`
- `?refresh=running`, `?refresh=updated`, `?refresh=failed` (the sidebar foot while feeds refresh, after a run, and with failing feeds)
- `?catchup=loading|streaming|done|stopped|error|truncated|uncited|stale|nothing` (Catch up on a fake bridge: nothing is stored or sent; `&source=folder:<id>` picks the source, `&catchuperror=<code>` the error, `&catchupback=1` opens an article from a chip)
- `?summary=fetching|loading|streaming|done|stopped|short|error|truncated|trimmed|hidden` (Summarise on a fake bridge, for the `select=` article: nothing is stored or sent; `&summaryerror=<code>` picks the error for `error`)
- `?narrate=preparing|playing|paused|buffering|error|truncated|done|unsupported` (the Listen dock for the `select=` article, which must have text, on a fake bridge with Gemini as the provider: nothing is sent, fetched or played, the numbers are samples and the dock's buttons do nothing; `&narrateerror=<code>` picks the error for `error`, default `ai-rate-limit`; `unsupported` makes Anthropic the provider so the toolbar shows Listen disabled, with no dock)
- `?view=settings&section=ai&ai=off|nokey|saved|testerror|keychain` (Settings › AI on a fake in-memory bridge: nothing is stored or sent)
- `?update=uptodate|never|checking|downloading|ready|available|error|disabled|store` (Settings › About and the sidebar's update line on a fake update bridge: nothing is checked, downloaded or opened; `&updatekind=deb|snap` for a .deb or snap install, the default for `available` is `deb`; `&updateerror=<code>` picks the error, default `network`; `store` is a Microsoft Store install, which the Store updates; add `&view=settings&section=about`)
- `?sync=syncing|synced|failed|signin|unsupported` (a demo Feedbin account, or for `unsupported` a demo Miniflux account treated as having no adapter for the session, open on a fake sync bridge: nothing is stored or sent; `&syncerror=<code>` picks the error for `failed`, default `sync-server`)
- `?platform=win32` (the app behaves as on Windows: `platform()` reports `win32`, `<html>` gets `data-platform="win32"`, a stand-in for the three caption buttons, 138 x 51 px at the physical top-right in both directions, is drawn, and `--wco-x`, `--wco-width` and `--wco-height` are defined. They mean what `env(titlebar-area-x|width|height)` means: the title-bar area the buttons leave free, so `--wco-x: 0px`, `--wco-width: calc(100vw - 138px)`, `--wco-height: 51px`. The `window` capability is faked, so the stand-in takes the colours and height Raven sends for the buttons, as Windows would, and `--wco-height` follows that height. Combine with `&lang=ar`, `&theme=dark`, `&view=settings`, `&catchup=`; development builds only)

The file's header comment lists them all. Add a parameter there when a new state is hard to reach by hand.
