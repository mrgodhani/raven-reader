# Tasks: Interface languages (i18n)

## Subagents and models

Work is delegated to subagents where a task is self-contained, with the model matched to difficulty: **Opus** for complex tasks, **Sonnet** for standard tasks, **Haiku** for simple, mechanical ones. Each task below names its agent. Rules:

- The main session stays the orchestrator: it briefs the subagent with the task text, the spec section and the files, checks the failing test was written first, reruns `npm test`, `npm run test:db`, typecheck and lint itself, and does the commit. A subagent's "done" is not accepted without those runs.
- Translation drafting in extraction tasks: one Sonnet subagent per language group (Romance and Germanic; Slavic and Turkish; Arabic; Japanese and Chinese), each given `en.json` keys, the glossary and the old app's catalog for that language.
- Parallel subagents only where the plan marks tasks independent (4 with 5 and 6; 19), and never on overlapping files. Otherwise tasks run in order.
- Each checkpoint gets one Opus review subagent (read-only) that checks the phase against the spec's success criteria before the checkpoint is reported.
- Model choices are defaults. A Haiku or Sonnet task that fails twice is re-run on the next model up, and the plan's results note records it.

Every task is test-first and ends with `npm test`, typecheck and lint green (`npm run test:db` where the database, contract or shared types are touched). Extraction tasks also keep every existing test passing with its assertions unchanged, add their new keys to `en.json` and draft all 14 translations in the same change. Plan: `tasks/plan-i18n.md`. Spec: `SPEC-i18n.md`.

## Phase A: foundations

- [x] Task 1: Languages table and System resolution
  - Agent: sonnet, pure functions with a fixed rule table; standard
  - Acceptance: `locales.ts` holds the 15 languages (code, endonym, name tag, direction, script, picker order). `resolveSystemLocale(preferred: string[])` follows spec §2: exact match, `zh` script and region rules, `pt-*` → `pt-BR`, base language, English last (`eu-ES, es-ES` → `es`, `pt-PT` → `pt-BR`, `zh-HK` → `zh-TW`, `ko-KR` → `en`). `formattingLocale(ui, preferred)` keeps `en-GB` vs `en-US` and `ar-EG` vs `ar-AE`.
  - Verify: `npx vitest run src/shared/i18n/resolve.test.ts`
  - Files: `src/shared/i18n/locales.ts`, `src/shared/i18n/resolve.ts`, `src/shared/i18n/resolve.test.ts`

- [x] Task 2: Translator, formatters and the catalog test harness
  - Agent: opus, core design: typed keys, bidi isolation, CLDR plurals, fallback; everything else builds on it
  - Acceptance: `createTranslator(locale, catalogs)` does typed lookup, `{param}` with U+2068/U+2069 isolation, numbers formatted for the locale, plural objects through `Intl.PluralRules`, English fallback with a dev warning. `format.ts` wraps dates, relative times, numbers, durations, sizes, lists, language names and a collator. `en.json` starts with the keys the tests need; `catalogs.test.ts` enforces parity, plural categories, placeholders, curly punctuation and the untranslated allow-list for every language file present (14 skeleton files that copy no English: they hold only the keys that exist so far, each drafted).
  - Verify: `npx vitest run src/shared/i18n`; typecheck rejects `t('no.such.key')`
  - Files: `src/shared/i18n/translate.ts`, `format.ts`, `catalogs/*.json`, `translate.test.ts`, `format.test.ts`, `catalogs.test.ts`

- [x] Task 3: The setting and the reactive layer
  - Agent: sonnet, store, composable and app wiring; standard
  - Acceptance: `Settings.language` (`'system' | LocaleCode`, default `'system'`); `sanitize` turns unknown values into `'system'`; existing settings files gain it through `mergeWithDefaults`. `useI18n()` exposes `t`, formatters, `locale`, `dir`, reactive to the store, and sets `<html lang dir>`. English is bundled; other catalogs load on demand and the app mounts after its catalog has loaded. `App.vue` wraps the app in a reka-ui `ConfigProvider` with `dir`, and `Toaster` gets `dir`. Switching mid-mount keeps selection and scroll.
  - Verify: `npx vitest run src/renderer/src/stores/settings.test.ts src/renderer/src/composables/useI18n.test.ts`; `npm run dev:web`, set the setting in `localStorage`, reload
  - Files: `src/shared/types.ts`, `stores/defaults.ts`, `stores/settings.ts`, `composables/useI18n.ts`, `App.vue` (+ tests)

- [x] Task 4: Bridge for the OS languages and the resolved language
  - Agent: sonnet, follows the existing bridge pattern across three layers; standard
  - Acceptance: `RavenApi` gains `preferredLanguages()` and `setLanguage(code)`; typed, exposed in the preload, handled in `ipc.ts` (argument checked against the 15 codes), with `dev:web` fallbacks in `backend.ts` (`navigator.languages`; a no-op). `useI18n` resolves System through it.
  - Verify: `npx vitest run src/renderer/src/lib/backend.test.ts src/main`; typecheck
  - Files: `src/shared/types.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/renderer/src/lib/backend.ts` (+ tests)

Checkpoint A: full suite, `test:db`, typecheck, lint green; the app looks identical and `<html lang>` follows the setting.

## Phase B: data hygiene

- [x] Task 5: Errors as codes, end to end
  - Agent: opus, crosses fetch, check, import, storage and display; closed code list and legacy-text compatibility need judgment
  - Acceptance: `src/shared/errors.ts` lists the closed set of codes (enumerated from the current sentences in `fetch.ts`, `importRunner.ts`, `opml.ts`, `opmlImport.ts`, `backend.ts`, `sample.ts`). `FetchResult.error`, `FeedCheck.error` and OPML invalid-entry reasons carry `{ code, status? }`; undici and unknown messages map to `network` and go to the log. `Feed.lastError` is stored as a code (`timeout`, `http:404`) in the existing column, rendered through the catalog where shown, and a stored non-code shows verbatim. Contract suite pins both in both backends. The sample library's `lastError` becomes a code.
  - Verify: `npx vitest run src/main/fetch.test.ts src/renderer/src/lib` then `npm run test:db`
  - Files: `src/shared/errors.ts`, `src/shared/types.ts`, `src/main/fetch.ts`, `src/renderer/src/lib/importRunner.ts`, `src/shared/backendContract.ts` (+ tests; display sites finish in Tasks 8 to 11)

- [x] Task 6: Name matching independent of the interface language
  - Agent: haiku, mechanical replacement of case folding and sort calls, covered by tests
  - Acceptance: one `foldName()` (fixed, locale-independent case fold) replaces every `toLocaleLowerCase()` in `library.ts` and `opml.ts`. Sorting by name goes through the formatters' collator for the interface language. "Inbox" and "INBOX" are duplicates and OPML folder matching gives the same result under `tr` as under `en`.
  - Verify: `npx vitest run src/renderer/src/lib/library.test.ts src/renderer/src/lib/opml.test.ts src/renderer/src/stores/library.test.ts`
  - Files: `lib/library.ts`, `lib/opml.ts`, `stores/library.ts`, `components/settings/FeedsSettings.vue`, `ImportExportSettings.vue` (sort only) (+ tests)

Checkpoint B: criteria 9 and 10 pass; `npm test`, `npm run test:db`, typecheck, lint green.

## Phase C: picker and extraction

- [x] Task 7a: Pseudo-locales, the `UiLocale` type and a session-only `?lang=`
  - Agent: sonnet, types across the i18n layer and a generator; standard
  - Acceptance: `pseudo.ts` holds a pseudo table (`en-XA` "Pseudo (long)": accented English padded at least 35% longer inside brackets, ltr; `ar-XB` "Pseudo (RTL)": English text, rtl) with `formatLocale: 'en'` and `mainLanguage: 'en'`, and generates each catalog from `en.json` (plural objects mapped form by form, `{placeholders}` and `{count}` untouched). A renderer-side `UiLocale = LocaleCode | PseudoCode` is used by `useI18n`: translator and formatters use `en` rules (so `ar-XB` keeps English plurals and dates and only its direction is rtl), `<html lang>` stays `en` for both, `<html dir>` follows the table, `setLanguage` sends `en` to the main process. `Settings.language` accepts pseudo codes and `sanitize` keeps them only in development builds (resets to `system` otherwise). `useI18n` exports `setSessionLanguage(code)`, which activates a language without touching the saved setting and returns its promise; a later change of the setting still wins. `preview.ts` takes `?lang=<code>` (the 15 or the two pseudo codes in development), awaits `setSessionLanguage` before mount, and documents it in its header comment.
  - Verify: `npx vitest run src/shared/i18n/pseudo.test.ts src/renderer/src/composables src/renderer/src/stores/settings.test.ts`; `npm run dev:web` at `?lang=de` and `?lang=ar-XB` (`<html dir>` and a translated string)
  - Files: `src/shared/i18n/pseudo.ts`, `composables/useI18n.ts`, `stores/settings.ts`, `src/shared/types.ts`, `dev/preview.ts` (+ tests)

- [x] Task 7b: Language picker, `Trans`, architecture-test scaffold
  - Agent: sonnet, picker UI, one small component and test rules; standard
  - Acceptance: a new `LanguagePicker.vue` in Appearance › Language, first group above Theme, per the design brief: 36px Select, "System (<endonym>)" then a separator, the 15 in fixed order, each endonym carrying its own `lang`, the secondary name from `Intl.DisplayNames` hidden when equal, the trigger showing the endonym; development builds add a "Development" group with the two pseudo-locales, labelled by the picker itself. It takes its own text through `t()` (the group title and description are the `language.*` keys). `Trans.vue` and a translator `segments(key, params)` export render sentences with elements inside (spec §4; `ReaderToolbar`'s `<b>Bi</b>onic` is the first user, converted in Task 9), tested in `translate.test.ts` and a component test. `i18n.arch.test.ts` exists with an enrolled-files list (physical left/right utilities, horizontal transforms without `rtl:`, static template text) and enrols `LanguagePicker.vue`; it also fails on raw bidi control characters (U+202A to U+202E, U+2066 to U+2069) anywhere in `src/` (agent-written code has twice put raw invisible ones in source). `resetI18nForTests()` goes in a shared `afterEach` for the tests that switch languages.
  - Verify: `npx vitest run src/renderer/src/components/settings src/renderer/src/components/i18n src/renderer/src/i18n.arch.test.ts src/shared/i18n/translate.test.ts`; `npm run dev:web`, pick a language in Appearance
  - Files: `components/settings/LanguagePicker.vue`, `AppearanceSettings.vue`, `components/i18n/Trans.vue`, `src/shared/i18n/translate.ts`, `i18n.arch.test.ts` (+ tests)

- [x] Task 8: Extract the shell
  - Agent: sonnet, extraction; Opus first writes the glossary, register and typography notes in `TRANSLATING.md` that every later draft follows
  - Acceptance: `Sidebar`, `AccountSwitcher`, `AppShell`, `SettingsPage` navigation and `App.vue` toasts take their text through `t()`, including `aria-label`s and tooltips; counts through the number formatter; `lib/accounts.ts` returns descriptors; truncated single-line labels get `title` only when cut. `TRANSLATING.md` is started here with the status table, per-language glossary, register and typography notes (spec §12), so the first drafts follow it. Files enrolled in the arch test. **From the review:** relax the catalog placeholder test so `{count}` may be absent from a plural category that matches exactly one integer in that language (Arabic dual "مقالتان"), still failing on added or other missing placeholders; add a catalog test that every English plural carries `{count}` (so a group made only of category names can't be mistaken for a plural); record in `TRANSLATING.md` that a broken catalog fails typecheck with a long type dump and the catalog test gives the readable failure, and the register choices Task 5's drafts used (German Sie, French vous, Russian вы, Turkish siz; informal Spanish, Italian, Portuguese, Dutch; Polish capitalised Twój; Chinese 你; Catalan impersonal).
  - Verify: `npx vitest run src/renderer/src/components/shell src/renderer/src/lib/accounts.test.ts`
  - Files: `components/shell/*.vue`, `SettingsPage.vue`, `lib/accounts.ts`, `catalogs/*.json`, `src/shared/i18n/TRANSLATING.md` (+ tests)

- [x] Task 9a: Extract the article list and the time formats
  - Agent: sonnet, extraction plus time formats; standard
  - Acceptance: `ArticleList`, `ArticleRow` and `ListDisplayMenu` use `t()`. `lib/time.ts` takes the formatting locale and a translator, with defaults that keep today's English (existing `time.test.ts` assertions unchanged): "Yesterday" and "just now" from the catalog, "N min ago" and "N h ago" as catalog plural messages (decided: English wording stays; `Intl.RelativeTimeFormat` can't produce it); list dates read "12. Nov" in `de` (the list drops a trailing period, as today), "11月12日" in `ja`, "Nov 12" in `en-US`, "12 Nov" in `en-GB`; the row's reading time ("2 min") is a plural message; counts through `format.number`. `lastError` shown in the list display goes through `describeStoredError`. Single-line labels that truncate get `vTruncTitle`. Files enrolled in the architecture test, logical utilities, English layout unchanged.
  - Verify: `npx vitest run src/renderer/src/components/reader/ArticleList.test.ts src/renderer/src/components/reader/ArticleRow.test.ts src/renderer/src/lib/time.test.ts src/renderer/src/i18n.arch.test.ts`
  - Files: `ArticleList.vue`, `ArticleRow.vue`, `ListDisplayMenu.vue`, `lib/time.ts`, catalogs (+ tests)

- [x] Task 9b: Extract the reading pane and players
  - Agent: sonnet, extraction; standard
  - Acceptance: `ArticleView`, `ReaderToolbar`, `ReaderPane`, `AudioPlayer`, `VideoEmbed` and `FileVideoPlayer` use `t()`; `ReaderToolbar`'s `<b>Bi</b>onic` goes through `Trans`; the reader's date and duration use the formatters; every place a feed's `lastError` is shown uses `describeStoredError` (already wired in Task 5) with the rest of the sentence translated. Media controls and scrubbers keep `dir="ltr"` (spec §8, wired for real in Task 18). Files enrolled, logical utilities, English layout unchanged.
  - Verify: `npx vitest run src/renderer/src/components/reader src/renderer/src/i18n.arch.test.ts`
  - Files: the six components above, catalogs (+ tests)

- [x] Task 9c: The reader toolbar at narrow widths
  - Agent: sonnet with the `impeccable` skill (layout and responsive behaviour), design call by the orchestrator; standard
  - Acceptance: found by the Task 9b screenshots: at the minimum window (960x580, default pane layout) the reader pane is about 500px and the toolbar clips "Open in browser" even in English; longer languages clip more. Fix it so that at 960x580 in English, German, Russian, Arabic and the long-text pseudo-language no toolbar label is clipped or overlapping: the toolbar adapts to the width of its own pane (a container query on the toolbar, not the window), first dropping the labels of secondary buttons to icon-only with their tooltips, then moving the lowest-priority actions into the existing "More…" menu, in a fixed priority order recorded in DESIGN.md; buttons never truncate or wrap (spec §10); direction-bearing icons mirror in RTL. DESIGN.md's Reader Toolbar entry is updated.
  - Verify: component tests for each width tier (stub the container width), `impeccable shot` at 960x580 in en, de, ru, ar, en-XA light and dark (look at them)
  - Files: `ReaderToolbar.vue`, `ReaderPane.vue` if the container lives there, `DESIGN.md` (+ tests)

- [x] Task 10: Extract the dialogs
  - Agent: sonnet, extraction; standard
  - Acceptance: `AddFeedDialog` (both steps, discovery and subscription errors as codes), `EditFeedDialog`, `FolderDialog`, `ConfirmDialog` use `t()`; `lib/library.ts` name problems and `lib/discovery.ts` results return descriptors. Address fields are `dir="ltr"`. Enrolled.
  - Verify: `npx vitest run src/renderer/src/components/dialogs src/renderer/src/lib/library.test.ts src/renderer/src/lib/discovery.test.ts`
  - Files: `components/dialogs/*.vue`, `lib/library.ts`, `lib/discovery.ts`, catalogs (+ tests)

- [x] Task 11: Extract Settings, feeds and import
  - Agent: sonnet, extraction with plurals and error codes; standard
  - Acceptance: `FeedsSettings`, `ImportExportSettings`, plus `lib/opml.ts`, `lib/importRunner.ts`, `stores/opmlImport.ts` (summaries, "Can't reach" reasons as codes, "No feeds found in {name}", the toast action label). Plurals for feed and folder counts. Enrolled.
  - Verify: `npx vitest run src/renderer/src/components/settings/FeedsSettings.test.ts src/renderer/src/components/settings/ImportExportSettings.test.ts src/renderer/src/lib/opml.test.ts src/renderer/src/stores/opmlImport.test.ts`
  - Files: the four settings and lib files above, `stores/opmlImport.ts`, catalogs (+ tests)

- [x] Task 12: Extract the remaining Settings and notices
  - Agent: sonnet, extraction; standard
  - Acceptance: `AccountsSettings`, `RefreshSettings`, `ProxySettings`, `AppearanceSettings` (rest), `SettingsGroup/Header`; `lib/cron.ts` (descriptions of the schedule, validation message), `lib/saveErrors.ts`, `stores/saveNotice.ts`, `lib/backend.ts` ("needs the desktop app"). Cron and proxy host and port fields `dir="ltr"`. Enrolled; the enrolled list now covers every renderer file with text.
  - Verify: `npx vitest run src/renderer/src/components/settings src/renderer/src/lib/cron.test.ts src/renderer/src/lib/saveErrors.test.ts src/renderer/src/stores/saveNotice.test.ts`
  - Files: the settings components and modules above, catalogs (+ tests)

Checkpoint C: criteria 1 to 3, 5 to 8 and 12 pass; en-XA screenshots of the reader, list header and every Settings section show no unbracketed text except feed content, names and the brand; every pre-existing test passes with assertions unchanged; `test:db` green. Review with the user before Phase D.

## Phase D: main process

- [x] Task 13: Menu bar
  - Agent: opus, platform-specific menu templates and the startup read-before-window ordering
  - Acceptance: `buildMenuTemplate(t, platform, dev)` is pure and keeps Electron's default structure with translated labels (spec §7); Help is dropped; Reload, Force Reload and Toggle Developer Tools exist only when `dev` is true and a packaged template contains none of them. `main/i18n.ts` reads `language` from `settings.json` synchronously before the menu and window are built (missing or corrupt file → System); `setLanguage` rebuilds the menu only when the resolved language changes. **From the review:** give the main process a static `catalogs/bundled.ts` map (all 15, so `t` works without awaiting) that the renderer never imports (lint rule); Linux `--lang` and the first menu need a synchronous `settings.json` read (`store.ts` reads asynchronously) and `app.getPreferredSystemLanguages()` before ready, so verify that call works before `ready`. `onLanguage` is already plumbed (Task 4) and fires after every activation, so the rebuild must be idempotent.
  - Verify: `npx vitest run src/main/menu.test.ts src/main/i18n.test.ts`; `npm run dev` in `de` once, by hand
  - Files: `src/main/menu.ts`, `src/main/i18n.ts`, `src/main/index.ts`, `src/main/ipc.ts` (+ tests)

- [x] Task 14: Dialogs, startup error box, Linux `--lang`
  - Agent: sonnet, dialogs and a launch switch; standard
  - Acceptance: OPML open and save dialog titles, filter names and the default file name come from the catalog in the current language at call time; the startup error box uses the language read at startup; on Linux the app appends `--lang=<resolved>` before ready. Argument validation in `ipc.ts` unchanged.
  - Verify: `npx vitest run src/main`; one manual check of both file dialogs in `de` and `ar`
  - Files: `src/main/ipc.ts`, `src/main/index.ts`, catalogs (+ tests)

Checkpoint D: criteria 3 (first paint), 15 and the menu tests pass; manual real-app check recorded in the plan.

## Phase E: right to left

- [x] Task 15: Logical utilities, shell and reading surface
  - Agent: haiku, mechanical conversion to logical utilities; the unchanged-English screenshot diff is the check
  - Acceptance: every physical left/right utility in `components/shell/**`, `components/reader/**` and `App.vue` becomes logical (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`, `border-s`, `rounded-s`, …); horizontal transforms get `rtl:`. English rendering is unchanged (screenshots before and after identical at 1360×860, light and dark). Enrolled in the physical-utility check.
  - Verify: arch test; `npm test`; `impeccable shot` before and after
  - Files: the components above

- [x] Task 16: Logical utilities, Settings and dialogs
  - Agent: haiku, mechanical conversion, as Task 15
  - Acceptance: same conversion for `components/settings/**` and `components/dialogs/**`, same unchanged-English check.
  - Verify: as Task 15
  - Result: nothing was left to convert. Every Settings and dialog file was already enrolled and clean (earlier extraction tasks converted them), which a scan of templates, script-built class strings and `side=` props confirmed. The popup `data-[side=…]` classes in `components/ui` are Task 17’s and are physical by design. No English rendering changed.
  - Files: the components above

- [x] Task 17: Logical utilities, shadcn primitives
  - Agent: haiku, mechanical conversion inside primitives, as Task 15
  - Acceptance: same conversion inside `components/ui/**` (switch thumb, select indicator, dropdown and context-menu insets, sheet and dialog slide-ins, scroll bar sides); `CLAUDE.md` notes that regenerated primitives must be re-converted. The physical-utility check now scans the whole renderer.
  - Verify: arch test; `npm test`; screenshots of a menu, select, switch and dialog
  - Files: `components/ui/**` (several small edits; commit per primitive group)

- [x] Task 18: Arabic behaviour
  - Agent: opus, subtle: what mirrors and what must not, key direction, traffic-light clearance
  - Acceptance: spec §8 as component tests and screenshots. Mirrored: Back arrow, disclosure and submenu chevrons, sliders, switches, import progress; layout panes order. Not mirrored: media controls and scrubbers (`dir="ltr"`), play glyph, Raven mark, search glyph. `dir="auto"` on feed and folder names, row titles and summaries, article title and body, account names, the search field; `dir="ltr"` on URLs, hosts, file names, cron and proxy fields. Traffic-light clearance in RTL. Pane widths persist per pane.
  - Verify: `npx vitest run` for the touched components; `ar` and `ar-XB` screenshots, light and dark
  - Result: `dir="auto"` on user content and `dir="ltr"` on URLs, hosts and file names (spec §8) with per-block `dir="auto"` in sanitized article bodies; directional icons mirror, enforced by a new architecture rule; traffic-light clearance on a Mac in RTL; ".opml" and ".xml" keep their leading dots in an RTL sentence. Already right and only verified in a browser (no change needed): pane order, splitter drag direction, per-pane width persistence across a direction change, slider, switches, radio and arrow-key direction, import progress, media controls. `stores/settings.ts` needed no change. Not exercised: macOS itself (traffic lights are unit-tested only).
  - Files: shell and reader components, `ReaderToolbar.vue`, `stores/settings.ts` if layout persistence needs a change

Checkpoint E: criteria 11 and 12 in `ar` and `ar-XB` screenshots at 960×580 and 1360×860.

## Phase F: type and close

- [x] Task 19: Typography by script
  - Agent: sonnet, CSS stacks and a rule test; standard
  - Acceptance: `main.css` `:lang()` stacks for `ja`, `zh-CN`, `zh-TW`, `ar` after Inter (spec §9); tracking zeroed for those languages; no `text-transform` or letter-spacing on translated strings; picker endonyms keep their own `lang`; the reading column keeps `lang="en"`. A CSS-level test checks the rules exist and the tracking reset covers headline, page title and title.
  - Verify: test; screenshots in `ja`, `zh-CN`, `zh-TW`, `ar`
  - Result: stacks and tracking reset in `main.css`, recorded in `.impeccable/design.json`; the article body now carries `lang="en"` (it had none, so under a non-English interface its hyphenation would have changed). A new check fails on `uppercase`/`lowercase`/`capitalize`/`italic` classes anywhere in the renderer. Screenshots taken in `ja`, `zh-CN`, `zh-TW`, `ar` on a machine with CJK and Arabic fonts but **none of the named faces** (no Noto, Hiragino or PingFang), so they show the fallback faces: glyphs, spacing and tracking are checked, the named stacks are checked by computed style and by test only. DESIGN.md’s named rules are Task 21.
  - Files: `assets/main.css`, `.impeccable/design.json` font stacks (+ test)

- [x] Task 20: Arch tests enforced for the whole renderer
  - Agent: sonnet, arch-test rules and allow-lists; standard
  - Acceptance: the enrolled list becomes a glob over `src/renderer/src/**/*.vue`; static text, `label`, `title`, `placeholder`, `aria-label`, `description`, `hint` containing letters fail unless allow-listed (brand, technical tokens); module-level translated constants fail. A catalog test checks that no `en.json` key is unused and none is missing.
  - Verify: `npx vitest run src/renderer/src/i18n.arch.test.ts src/shared/i18n`
  - Result: the enrolled list is gone: every `.vue` file in the renderer (ui primitives included) is checked for physical utilities, bare transforms, directional icons, case and italic classes and untranslated text, so a new file is covered the moment it exists. The text rule now also reads interpolations (`{{ 'Close' }}`, ternaries, template literals) and bound attributes (`:title="'Close'"`), skipping `t(...)` arguments and literals only compared with something. It found two real gaps, the "Close" in `DialogFooter` and `DialogScrollContent`, now translated. Module-level translations (`const x = t(...)` outside any function) fail, found with the TypeScript parser; none existed. The catalog test fails on an unused `en.json` key, a key-shaped name with no message, and on an error code without an `errors.*` message or the reverse (the only keys built at run time). Each new rule was checked by planting a violation and watching it fail.
  - Files: `i18n.arch.test.ts`, `catalogs.test.ts`

- [x] Task 21: Documents
  - Agent: sonnet, documents; standard
  - Acceptance: `TRANSLATING.md` complete (status table with all 14 as "Draft, needs native review", glossary, register, typography, how to add a string, the Noto packages for Linux). `DESIGN.md` gets the three named rules (Native Script, Mirror, Labels Breathe), the Language Picker component, the RTL layout note and the Do's and Don'ts; `.impeccable/design.json` updated. `PRODUCT.md` records the decisions and the build status. `CLAUDE.md` gets the i18n conventions (add a string = English first plus 14 drafts, logical utilities only, errors as codes, `?lang=`).
  - Verify: read-through; `npm run lint` (prettier covers the markdown)
  - Result: `src/shared/i18n/TRANSLATING.md` was already complete from the earlier tasks (status table with all 14 as "Draft, needs native review", glossary, register, typography, how to add a string, Noto packages), so it only needed checking. `DESIGN.md` and `.impeccable/design.json` gain the Native Script, Mirror and Labels Breathe rules, the script stacks, an RTL layout section, the Language Picker component and the new Do's and Don'ts. `PRODUCT.md` records the decision and build status, including what isn't checked yet (screenshot matrix, packaged app, CJK and Arabic faces on Linux). `CLAUDE.md` gets an Internationalisation section. Prettier is not run on `DESIGN.md`'s front matter, which it would re-quote.
  - Files: the five documents

- [x] Task 22: Screenshot matrix and real-app check
  - Agent: sonnet, screenshot passes and fixes; Opus handles any RTL or layout defect it finds
  - Acceptance: the spec's matrix captured through `dev:web`: en-XA, de and ru at 960×580 with the sidebar at its minimum and at 1360×860; ar and ar-XB, light and dark; ja and zh-TW at 1360×860. Surfaces: reader with an article, list header, every Settings section, Add Feed (both steps), OPML preview and progress, confirm dialogs, a toast. Fixes found are applied in one batch. One manual pass in `npm run dev` (de and ar): menu bar, both file dialogs, a language switch with an article open. Results recorded under "Results" below, including what could not be exercised (Linux fonts, packaged build).
  - Verify: the four commands, then `npm run build` and a look at the packaged picker (no pseudo-locales)
  - Result: skipped on the owner's instruction (2026-11-30). The screenshot matrix, the manual pass in `npm run dev` and the packaged-picker check were not run, so RTL layout, text expansion and the menu bar and file dialogs have been verified by tests and earlier per-task screenshots only, and the Linux CJK and Arabic faces and the packaged build are unchecked.
  - Files: `tasks/plan-i18n.md` (results only) plus any fixes

Checkpoint F: all 18 success criteria; `npm test`, `npm run test:db`, `npm run typecheck`, `npm run lint` pass; no test weakened.
