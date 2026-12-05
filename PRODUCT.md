# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Electron + Vue 3 + TypeScript on electron-vite (the existing scaffold). UI built with Tailwind CSS and shadcn-vue, both chosen by the user. Tests with Vitest + Vue Test Utils, written test-first.

## Users

Heavy feed readers. They follow many sources (blogs, news sites, podcasts, YouTube channels) and get through hundreds of new items a day at a desktop. Some already run a sync service (Miniflux, FreshRSS or Feedbin) and want a calm local desktop client for it. Others subscribe to feeds directly in the app.

## Product Purpose

Raven Reader is a desktop reader for RSS/Atom feeds, podcasts and YouTube channels, built so people can read, listen and watch without distractions. It succeeds when a reader can clear a large unread backlog quickly, then settle into a single article with nothing else competing for attention.

## Positioning

A Reeder-class reader for macOS and Linux that is local-first: subscriptions, reading state and favourites live on the reader's machine. Sync is bring-your-own. Raven connects to the reader's existing Miniflux, FreshRSS or Feedbin account, and there is no Raven-hosted account or sync service. AI features are optional, run only on the reader's own API key, and are off by default.

## Operating Context

- A desktop window on macOS or Linux, often left open through the working day and returned to in short sessions.
- Light and dark appearance are both required. Dark mode is a first-class theme, not an afterthought.
- Layout is a Slack-like three-pane window, and every pane is resizable: sources (feeds and folders) | article list | reading pane.
- Content arrives from many publishers in inconsistent shapes: some items carry full text and images, others only an excerpt, an audio enclosure or a video.

## Capabilities and Constraints

Confirmed capabilities:

- Subscribe to RSS/Atom feeds, podcasts and YouTube channels.
- Adding a feed starts with discovery. The reader pastes a site or feed address (for example "vox.com"), and Raven finds every feed the site advertises, falling back to common feed paths when it advertises none. It checks each feed and lists the working ones with type, item count and last update. The reader can subscribe to several at once, into a chosen folder, and the chosen feeds' current articles are imported immediately (decided 2026-11-29). Discovery doesn't depend on the scheme (decided 2026-11-29): the reader can type a bare domain, `http://`, `https://`, `feed://` or `feed:<address>`; with no scheme or `https` Raven tries `http` if the site can't be reached over https, and the other way round for an explicit `http`. The same feed at addresses that differ only by scheme, `www.` or a trailing slash counts as one feed, both when listing and when checking whether the reader already follows it. A YouTube channel address (`youtube.com/channel/UC…`) goes straight to its feed, and an Apple Podcasts link (`podcasts.apple.com/…/id…`) is turned into the show's own feed through Apple's public lookup (`itunes.apple.com`, the one third-party host discovery calls); any other podcast page works when it advertises its feed. RSS 0.9x/1.0/2.0, RDF, Atom 0.3/1.0 and JSON Feed 1.0/1.1 are read, including sloppy XML (bare ampersands, HTML entities) and relative links. Audio and video attached to items are kept from `<enclosure>`, `media:content`, Atom `rel="enclosure"` links and JSON Feed attachments, with the kind taken from the MIME type, then `medium`, then the file extension. A video file plays in the reader with a native player (nothing is requested until the reader presses play); a feed whose items mostly carry video is a Video feed. While adding a feed the reader can pick any folder or make a new one in the dialog.
- Accounts, Reeder-style (decided 2026-11-29). The library on this computer is the **Local** account. It always exists, comes first and can't be removed, so Raven works fully with no sync at all. Sync is optional: the reader can add any number of Miniflux, FreshRSS and Feedbin accounts, including several of the same service. Each account keeps its own feeds, folders and articles. When more than one account exists, the top of the sources sidebar becomes an account switcher (like a Slack workspace switcher) listing every account with its unread count. Picking one scopes the sidebar, article list, counts and Feeds & folders to that account, and the last account opened is restored on the next launch. Settings › Accounts lists every account, shows each one's details, and lets the reader add, rename and remove sync accounts. Removing an account deletes its key from the keychain and its copy of the library from this computer; nothing changes on the service.
- Organise subscriptions into folders. Create, rename and delete folders. Edit and delete feeds.
- Every feed shows its website's favicon.
- The article list is one continuous list, newest first, with no Today/Yesterday grouping. Each row carries its own time. The list is searchable and shows a thumbnail when the item has one.
- A row's time says how long ago the article came out (decided 2026-12-02): "just now", "12 min ago", "15h ago", "1 day ago", up to "6 days ago"; from a week on it shows the date ("12 Nov", or "3 Jan 2025" in another year). Hovering the time shows the exact date and time. The times keep up while the list stays open. The sidebar's "Updated …" line and the Add feed dialog use the same wording.
- The reader configures what each article-list row shows. At minimum, a short summary excerpt and the thumbnail can each be switched on or off (the user's examples). Further row options, such as feed name/icon and reading time, are proposals until confirmed.
- Reading pane: its toolbar always offers share, full article (fetches the article's own web page, not offered on podcast or video items), open in browser, font size, bionic reading and favourite.
- Settings is reachable from a persistent, labelled entry point in the sources sidebar.
- Bionic reading, toggled per article while reading.
- Podcasts play inside the episode view, and audio stops when the reader navigates away. YouTube videos play inside the reading pane.
- Settings is its own page, not a modal. There the reader configures and manages feeds and folders in bulk (select many, move between folders, edit, delete; create, rename and delete folders). It also holds accounts, the background refresh schedule (cron-style interval), appearance and proxy configuration.
- Feed refresh (decided 2026-12-01; see `spec/SPEC-feed-refresh.md`). Raven checks the Local library's feeds on the schedule from Settings › Refresh (an interval, a cron expression, or manual only), once at launch when a run is due or a scheduled time passed while Raven was closed, and on demand from the sidebar's Refresh button. A run checks every feed that isn't paused, a few at a time; one feed failing never stops the others, and a feed that answers "not modified" is not downloaded again. Refresh adds new articles and never touches read or favourite state. By default Raven keeps running after the window closes while a schedule is set, in the menu bar (macOS) or system tray (Linux), so the schedule carries on; the reader can turn that off with "Keep refreshing when the window is closed", and where the desktop shows no tray icon, closing the window quits. The sidebar foot says "Refreshing feeds · X of Y" during a run, "Updated {time}" after it, and how many feeds couldn't be checked. Sync accounts are not refreshed yet.
- Service sync (decided 2026-12-05; see `spec/SPEC-service-sync.md`). Sync is built as one provider-neutral engine that every service plugs into as an adapter, and Feedbin is the first. A sync account follows the same refresh schedule as Local, including at launch and with the window closed. Its subscriptions and folders come from the service and are read-only in Raven for now; subscriptions are managed on the service. Read state and favourites (the service's stars) sync both ways. Changes made in Raven are kept until the service accepts them, so they survive going offline. Raven's change stands until then, and after that the service's state wins. The first sync brings all unread and starred articles and the last 30 days. A feed in several folders on the service sits in the first, alphabetically, because a Raven feed has one folder. Adding an account checks the credentials with the service first; a rejected password later shows the account as needing sign-in. Miniflux and the Google Reader API services (FreshRSS, Inoreader, The Old Reader) follow on the same engine.

- Import & export (Settings section, decided 2026-11-29). Import reads an OPML file from another reader (pick or drop, up to 5 MB) and shows a preview before anything is added. The preview lists folders and feeds, marks feeds already followed (skipped) and invalid entries. The reader can untick folders or feeds. Imported feeds are then checked with visible progress and their current articles imported. Failures are flagged "Can't reach" with the reason, never dropped, and the check keeps running if the reader leaves Settings. Folders match by name, missing ones are created, and nested OPML folders flatten to "Parent / Child". Export writes OPML 2.0 for everything, chosen folders, or the feeds selected in Feeds & folders.
- Interface languages (decided 2026-11-29; see SPEC-i18n.md). Raven's interface comes in 15 languages: English, Català, Deutsch, Español, Français, Italiano, Nederlands, Polski, Português (Brasil), Türkçe, Русский, العربية, 日本語, 简体中文 and 繁體中文, the set the earlier Raven Reader shipped. It follows the operating system's language by default; the reader can choose another in Settings › Appearance, and the change applies at once and is remembered. Arabic is laid out right to left. Dates, times and numbers follow the language's conventions. Articles and the names of feeds, folders and accounts are never translated, and an article's text direction follows its own text. The brand stays "Raven Reader" in Latin script everywhere. The menu bar is Raven's own, translated, with no Help menu linking elsewhere, and its reload and developer-tools items exist only in development builds. The translations are drafts written by Claude and not yet reviewed by native speakers; the app shows no draft marker, and `src/shared/i18n/TRANSLATING.md` tracks the review status of each language.
- Full article and code blocks (decided 2026-11-29; see `SPEC-full-article.md`). Full text is fetched only when the reader presses Full article, from the article's own web page, and it is saved to the library, so a saved article opens with its full text with no request, offline. The button switches between full text and feed text for the session, with no fetch. A failure is reported under the feed text with its real reason, Try again and Open in browser, and nothing is saved. Search does not index full text. Code blocks in any article are coloured by language, from the publisher's label when there is one and from a guess among common languages when there isn't, and stay plain when neither is clear. Each block has a Copy button. Highlighting uses highlight.js (decided 2026-11-29).
- AI features (decided 2026-12-02; see `spec/capability-map-ai.md`). AI is off until the reader turns it on in Settings › AI, and it runs only on the reader's own key, for one of four providers: Google Gemini, Anthropic Claude, OpenAI and OpenRouter. Keys are encrypted in the system keychain, and only the main process uses them. Each provider's model list is fetched live, so every text model the key can use is offered and Raven hardcodes no model names. One provider and model are active at a time. V1 has two features, both run only when the reader asks. **Summarise** (reader toolbar) streams a short summary above the article; it says which model wrote it, is saved with the article and shows again on reopening. **Catch up** (list header) builds a topic-grouped briefing of the open source's newest unread articles in the reading pane, linking every point to its articles, listing what it didn't cover, and offering to mark exactly those articles read; the latest catch-up for each source is kept. Catch up sends each article’s title, feed name, date and stored excerpt (at most 280 characters), for at most 100 of the source’s newest unread articles, and never the article body (decided 2026-12-04). Mark covered as read marks only the articles the briefing cites (decided 2026-12-04). Nothing is sent to a provider until the reader acts, and Settings › AI says plainly what is sent where before the switch is turned on. While AI is off, no AI control appears outside Settings.
- Every setting and preference persists. Changes are saved on the machine as they're made and restored on the next launch, so nothing is a one-time setting. This covers article-list display options, appearance (theme, default font size), refresh schedule, proxy, accounts and the account last opened, folders and feeds, and the resizable pane widths.

Constraints:

- Platforms: macOS and Linux only. No Windows build.
- Local-first. No Raven-hosted backend.
- AI is opt-in and uses the reader's own key. V1 ships Summarise and Catch up, both on demand (decided 2026-12-02).

Decided against or undecided:

- A dedicated keyboard-shortcut system is not a product requirement (deselected 2026-11-28). Standard keyboard access and focus order still apply.
- Window size (decided 2026-11-29): the window can't be made narrower than 1024 px, a landscape tablet. The sidebar and article list keep minimum widths (17% and 28%) that hold at that size, so neither overflows.
- A per-feed "always open the full article" option is decided against for V1 (2026-11-29).
- Full text in search is not in V1 (2026-11-29). Changing that needs asking first.
- Notifications and multi-window are not specified yet. Ask before adding them.
- Deferred from AI V1 (2026-12-02): translating articles, a scheduled daily digest, local models (Ollama, LM Studio), podcast and YouTube summaries, asking questions about an article, and summarising automatically on open. Not proposed: AI ranking or filtering of the list, and semantic search.

Build status (2026-12-01): the library is stored in a SQLite database on this computer (decided 2026-11-29; see SPEC.md). A real profile starts empty, with no sample content and no import of earlier JSON data, because none existed. The full sample library survives only as a development profile (`npm run dev:sample`) and in `dev:web`. Articles load a page at a time, so the list, counts and search are built for around 50,000 articles. If the database file is damaged, the app keeps it aside as `raven.db.corrupt-<time>`, starts a new one and says so; if it is locked or unusable, the app opens empty, doesn't save, and says so. Feed discovery (any scheme, any of the formats above, YouTube channels and Apple Podcasts links) and the one-time import of a newly added feed's articles are real (fetched in the main process). Full article is real: the button fetches the article's page in the main process, extracts its text in the reader, saves it to the library and shows it, and failures are reported in place. Code blocks are coloured and carry a Copy button. Not yet checked: the real-network smoke check against live sites, so how well extraction holds on today's pages is not yet confirmed. Automatic refresh is real for the Local library (2026-12-01): the schedule, launch run, Refresh button and background refresh with the window closed are wired, and not yet checked in the packaged app (the smoke check is open in `tasks/plan-feed-refresh.md`). Service sync and the proxy are not wired yet, and discovery and full-article fetches don't use the proxy setting yet. Sync accounts can be added, named and removed, and their credentials are saved encrypted, but nothing is downloaded from a service yet: a sync account's library stays empty and says so, adding feeds stays with Local, and OPML import and export work on Local. Interface languages (2026-11-30): all 15 are wired in both processes, including the menu bar, the file dialogs, error messages and Arabic layout, and every catalog is a draft awaiting native review. Not yet checked: the screenshot matrix and a manual pass in the packaged app, and the Japanese, Chinese and Arabic faces on Linux, which have only been seen with fallback fonts. AI features (2026-12-02) are decided and specified. The foundation and Settings › AI are built (2026-12-04): the reader can turn AI on, choose Claude, Gemini, OpenAI or OpenRouter, save a key to the system keychain (a Linux keychain that would store it as plain text is refused), pick from the provider's live model list and test the connection. The four provider adapters are written against each provider's documented API and tested against recorded fixtures and a mock server. Catch up is built (2026-12-04): from the list header, and from an empty reading pane, it builds a topic-grouped briefing of the open source’s newest unread articles in the reading pane, with each point linked to its articles, a Not covered list and a Mark covered as read button. Summarise is not built yet, and Catch up is not yet checked with a real key (the smoke check in `tasks/todo-ai-digest.md`) or in rendered screenshots. Not yet checked: a real key against each provider (the smoke check in `tasks/plan-ai-providers.md`), and the 14 non-English catalogs are drafts awaiting native review. Feed content is not translated, and Chromium's own strings (video control tooltips, form validation) and macOS's own menu items follow the system or launch language and don't switch live.

## Brand Commitments

- Name: Raven Reader ("Raven" in tight spaces).
- Logo: reuse the existing Raven mark from ravenreader.app: a raven silhouette inside a circle filled with a yellow-to-cyan gradient (#FFD53F to #22E3FF), plus the "Raven" wordmark. Use it as supplied, never redrawn.
- Style: minimalist (the user's word).
- Dark mode is "midnight black" (the user's words): a near-black ground, not dark grey.
- Typography in the spirit of Notion and Linear (the user's reference): a clean, neutral UI sans.
- Visual direction (chosen 2026-11-28, after the user saw three rounds of alternatives): the category standard, played straight. That means a neutral three-pane reader in Inter with one blue accent and no thematic quirk. The quality bar is Reeder, Linear and Notion: match their craft, density and calm.
- UI kit: Tailwind CSS + shadcn-vue.

## Evidence on Hand

- Logo SVGs from ravenreader.app: the round app mark and the "Raven" wordmark.
- No real subscriber data, testimonials, metrics or screenshots of this new product exist. Every feed, article, podcast and video in the sample library is synthetic; it is dev-only, and a real profile never contains it.

## Product Principles

1. The content is the product. Chrome recedes until it is needed, and nothing competes with the article being read.
2. Built for volume. Scanning, searching and clearing hundreds of items must stay fast and legible.
3. The reader's data stays the reader's. Local by default, sync through services they already own, AI only on their own key.
4. One calm surface for every medium. Articles, podcasts and videos share the same reading pane and controls.
5. Comfort is adjustable in the moment: font size, bionic reading and full content are one action away while reading.

## Accessibility & Inclusion

Bionic reading and adjustable font size are first-class reading aids and stay reachable from the reading pane. Both light and dark themes must keep text legible.
