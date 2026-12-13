# Dev preview state

Moved out of `CLAUDE.md`, which keeps the rules most tasks need. Sections named in bold (**Persistence**, **Connections**, …) are in the files listed there.

**Dev preview state.** `src/renderer/src/dev/preview.ts` (development builds only) opens the app in a given state from URL parameters, for screenshots and review. Examples:

- `?theme=dark&select=<articleId>&bionic=1`
- `?view=settings&section=import&opml=demo&opmlstart=1&fetchdelay=8000`
- `?accounts=demo&account=miniflux-demo&menu=accounts`
- `?refresh=running`, `?refresh=updated`, `?refresh=failed` (the sidebar foot while feeds refresh, after a run, and with failing feeds)
- `?catchup=loading|streaming|done|stopped|error|truncated|uncited|stale|nothing` (Catch up on a fake bridge: nothing is stored or sent; `&source=folder:<id>` picks the source, `&catchuperror=<code>` the error, `&catchupback=1` opens an article from a chip)
- `?summary=fetching|loading|streaming|done|stopped|short|error|truncated|trimmed|hidden` (Summarise on a fake bridge, for the `select=` article: nothing is stored or sent; `&summaryerror=<code>` picks the error for `error`)
- `?view=settings&section=ai&ai=off|nokey|saved|testerror|keychain` (Settings › AI on a fake in-memory bridge: nothing is stored or sent)
- `?update=uptodate|never|checking|downloading|ready|available|error|disabled` (Settings › About and the sidebar's update line on a fake update bridge: nothing is checked, downloaded or opened; `&updatekind=deb|snap` for a .deb or snap install, the default for `available` is `deb`; `&updateerror=<code>` picks the error, default `network`; add `&view=settings&section=about`)
- `?sync=syncing|synced|failed|signin|unsupported` (a demo Feedbin account, or for `unsupported` a demo Miniflux account treated as having no adapter for the session, open on a fake sync bridge: nothing is stored or sent; `&syncerror=<code>` picks the error for `failed`, default `sync-server`)

The file's header comment lists them all. Add a parameter there when a new state is hard to reach by hand.
