# Spec: Interface languages (i18n) — V1

Status: proposed (2026-11-29)

Raven Reader's interface is English only. This spec adds 15 interface languages, the same set the old Raven Reader (github.com/hello-efficiency-inc/raven-reader, archived 2023, MIT) shipped translation files for. Arabic is laid out right to left. It covers what the reader sees and chooses, the translation system that both processes use, formatting, right-to-left layout, typography by script, and the design rules DESIGN.md must record. It inherits commands, conventions and boundaries from `CLAUDE.md` unless stated here.

One spec, not a capability map: language choice, catalogs, formatting, RTL and the menu bar have one consumer (the reader) and one data path (the resolved language), and none ships usefully without the others.

## Objective

A reader whose language is one of the 15 can use every part of Raven in it: menus, buttons, tooltips, dialogs, notices, errors, empty states, the menu bar and file dialogs. Dates and numbers follow their conventions, and in Arabic the layout reads right to left. Raven follows the operating system's language by default. The reader can choose another language in Settings › Appearance, and the change applies straight away and is remembered.

Feed content is not translated. An article stays in the language it was written in. Its text direction follows the text itself, so an Arabic feed reads right to left in an English interface and the other way round.

Done means every success criterion below passes under `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`, plus the screenshot checks listed under Testing.

## What the old app shipped (evidence)

The old app gives three different answers. This spec takes the widest one, its translation files.

| Source | Languages |
|---|---|
| `public/locales/*/translation.json` | 15: ar, ca, de, en, es, fr, it, ja, nl, pl, pt-br, ru, tr, zh-CN, zh-TW (plus an `en-US` duplicate of `en`) |
| In-app Language menu (`src/main/menu.js`) | 11: no ar, de, it or zh-TW. Those were reached only by OS-language detection |
| README "Supported Locale" | 11: no es or ja (and no ar or zh-TW) |

Its 148 keys were English sentences for a different UI, so they can't be imported. Completeness: ca 118, nl 93 and tr 98 of 148 keys; every other language 142 to 148. Its menu labels had mistakes that this spec fixes: "Spanish", "Polish" and "Brazilian portuguese" written in English, "Pусский" with a Latin P, and "Türk" for Turkish (the language is "Türkçe"). Its word choices serve as a reference glossary where they are idiomatic. Its German used the formal "Sie".

## Current behavior (what I found in the code)

| Area | Today |
|---|---|
| Strings | About 250 English strings hard-coded across 23 components (`components/**`, `components/ui/**` excluded) and 10 TS modules (`lib/cron.ts`, `lib/saveErrors.ts`, `lib/accounts.ts`, `lib/library.ts`, `lib/opml.ts`, `lib/importRunner.ts`, `lib/backend.ts`, `stores/saveNotice.ts`, `stores/opmlImport.ts`, `lib/time.ts`). |
| Main process | English in `fetch.ts` error sentences, the OPML open/save dialog titles and filters (`ipc.ts`), the default export name "Raven Reader subscriptions.opml", the startup error box (`index.ts`). No custom menu: Electron's default English menu bar (with Help links to electronjs.org). |
| Errors | `FetchResult.error`, `FeedCheck.error` and `Feed.lastError` are English sentences. `lastError` is persisted (`feeds.last_error` text column), so stored errors could never change language. |
| Formatting | `lib/time.ts` already takes an optional `locale` for `Intl.DateTimeFormat`, but "Yesterday", "just now", "min ago" and "h ago" are English literals. Counts and durations are not locale-formatted. Sorting uses `localeCompare()` with no locale (follows Chromium's launch locale). Name matching uses `toLocaleLowerCase()` with no locale, so a Turkish launch locale would change which folder names count as duplicates. |
| Direction | `<html lang="en">` is static, no `dir`. About 100 physical left/right utilities in 33 component files (`pl-`, `ml-`, `left-`, `text-left`, `translate-x-`, …). No reka-ui `ConfigProvider`. reka-ui's Splitter, menus, Select, Slider and RadioGroup already honour `dir`; vue-sonner takes a `dir` prop. |
| Type | `--font-sans: 'Inter Variable', ui-sans-serif, system-ui, …`. The bundled Inter covers Latin, Latin Extended (ca, pl, tr), Cyrillic (ru), Greek and Vietnamese; no Arabic or CJK. The reading column has `hyphens: auto` and inherits `lang="en"`. |
| Dev preview | `dev/preview.ts` opens states from URL parameters; no language parameter. |

## New behavior

### 1. The languages

| Code | Picker label (endonym) | Name tag for `Intl.DisplayNames` | Direction | Script / face |
|---|---|---|---|---|
| `en` | English | `en` | ltr | Inter (source language) |
| `ca` | Català | `ca` | ltr | Inter |
| `de` | Deutsch | `de` | ltr | Inter |
| `es` | Español | `es` | ltr | Inter |
| `fr` | Français | `fr` | ltr | Inter |
| `it` | Italiano | `it` | ltr | Inter |
| `nl` | Nederlands | `nl` | ltr | Inter |
| `pl` | Polski | `pl` | ltr | Inter |
| `pt-BR` | Português (Brasil) | `pt-BR` | ltr | Inter |
| `tr` | Türkçe | `tr` | ltr | Inter |
| `ru` | Русский | `ru` | ltr | Inter (Cyrillic) |
| `ar` | العربية | `ar` | **rtl** | system Arabic face |
| `ja` | 日本語 | `ja` | ltr | system Japanese face |
| `zh-CN` | 简体中文 | `zh-Hans` | ltr | system Simplified Chinese face |
| `zh-TW` | 繁體中文 | `zh-Hant` | ltr | system Traditional Chinese face |

Codes are BCP 47 (`pt-BR`, not the old `pt-br`). Language data comes from this one table (`src/shared/i18n/locales.ts`), and everything else reads it.

### 2. Choosing a language

- New setting `Settings.language: 'system' | LocaleCode`, default `'system'`. `sanitize` turns any unknown saved value into `'system'`. Because `mergeWithDefaults` fills in missing fields, existing settings files gain it with no migration.
- **System resolution.** Raven walks the OS's preferred languages in order (`app.getPreferredSystemLanguages()`; `navigator.languages` under `dev:web`) and takes the first that matches. A tag matches by exact code first, then by these rules: `zh-Hant*`, `zh-TW`, `zh-HK` and `zh-MO` → `zh-TW`; `zh-Hans*`, `zh`, `zh-CN` and `zh-SG` → `zh-CN`; `pt-*` → `pt-BR`; otherwise the base language if it's supported (`de-AT` → `de`, `en-GB` → `en`, `ar-EG` → `ar`, `es-419` → `es`). If nothing matches, English. Example: OS list `eu-ES, es-ES` gives `es`.
- **Switching is live.** Choosing a language re-renders every string straight away, with no reload. It also updates `<html lang dir>`, rebuilds the menu bar and switches the main process's strings. It keeps the selected source and article, the article list's scroll position, the open Settings section and focus on the picker. A toast already on screen keeps its text. The next catalog loads before the switch, so there is never a frame with mixed languages.
- **Startup has no English flash.** The main process reads `language` from `settings.json` before it builds the menu bar or window, falling back to System if the file is missing or unreadable. The renderer mounts only after its catalog has loaded.
- If the OS language changes while Raven is open on System, Raven picks it up at the next launch.

### 3. What is and isn't translated

Translated: every string Raven writes, in both processes. That covers visible text, `aria-label`, `title` tooltips, placeholders, toasts, dialog and notice copy, error messages, empty states, live-region announcements, the menu bar, OPML file dialogs (titles and filter names), the default export file name, the startup error box, and the cron and refresh descriptions in `lib/cron.ts`.

Not translated: feed and article content, feed, folder and account names the reader or a service supplied, the brand "Raven Reader" / "Raven" (kept in Latin script in every language), technical tokens (OPML, RSS, Atom, JSON Feed, cron expressions, URLs, HTTP status numbers), the dev sample library's content, and console logs.

### 4. Translation system (no new dependency)

A small typed module in `src/shared/i18n/` that the main process and the renderer share:

- **Catalogs** are JSON, one per language (`catalogs/en.json` is the source), with nested keys by area (`settings.appearance.language.title`). Values contain no HTML.
- **Lookup** with `t(key, params?)`. Keys are typed from `en.json`, so a misspelt or missing key fails `npm run typecheck`.
- **Interpolation** uses `{name}`. An interpolated value is wrapped in Unicode bidi isolates (U+2068 … U+2069) only when its direction can differ from the sentence's: in every right-to-left interface language, and, in any language, when the value itself contains right-to-left script (Arabic, Hebrew, Syriac, Thaana, N'Ko) or bidi control characters. So a feed name, host or file name can't scramble an Arabic sentence, and an Arabic feed name can't scramble an English one, while English text with Latin values stays plain text with no invisible marks. Stray bidi controls inside a value are stripped first, so a feed name can't end an isolate early (amended 2026-11-29 after the Checkpoint A review: always isolating put invisible marks into plain English output and broke success criterion 7).
- **Plurals** are an object keyed by CLDR category (`zero`, `one`, `two`, `few`, `many`, `other`), selected with the platform's `Intl.PluralRules`, with `{count}` formatted for the locale. Arabic needs six forms, Polish and Russian need `few` and `many`, Japanese and Chinese only `other`.
- **Sentences with elements inside** (a link or a button within a sentence) use a `<Trans>` component with named slots. Fragments are never concatenated and `v-html` is never used for translated text.
- **Fallback.** A key missing from a language falls back to English with a dev-console warning. The catalog tests make this impossible in a release.
- **Loading.** English is bundled. Other renderer catalogs are split per language and loaded on demand. The main process bundles all of them (small).
- **Renderer access** is through `useI18n()`, which exposes `t`, the formatters, `locale` and `dir`, reactive to the settings store. Modules that produce copy today (`saveErrors.ts`, `cron.ts`, `opmlImport.ts`, …) return message descriptors (`{ key, params }`) or take `t`; they don't return English.

Alternatives considered. vue-i18n covers the renderer only, has its own message syntax, and needs custom plural rules for ar, pl and ru. i18next with i18next-vue was the old app's choice; it means two dependencies plus a backend, and its fs backend wrote missing keys to disk at runtime. Neither helps the main process the way a shared module does.

### 5. Formatting

- **Formatting locale:** if one of the OS's preferred languages has the same base language as the interface language, that full tag is used (keeping en-US vs en-GB date order, and ar-EG Arabic-Indic digits vs ar-AE Western digits); otherwise the interface language's own code. Chinese and Portuguese use the interface code (zh-CN, zh-TW, pt-BR) whatever regional variant the OS reports, since Raven doesn't distinguish their regional formats.
- Dates and times (`formatListTime`, `formatLongDate`) use the formatting locale. The list keeps its 24-hour times as today. "Yesterday", "just now", "N min ago" and "N h ago" all come from the catalog (the last two as plural messages, so English keeps today's wording; `Intl.RelativeTimeFormat` can't produce "5 min ago"). Decided 2026-11-29. Superseded 2026-12-02: list rows now show relative times through `formatAgo`, with a new `time.daysAgo` plural message, and `time.yesterday` is gone (see PRODUCT.md).
- Every number shown (counts, unread badges, durations, sizes, percentages, progress) goes through `Intl.NumberFormat` for the formatting locale. Tabular numerals stay, under the Counting Numerals rule.
- Language names in the picker come from `Intl.DisplayNames`; lists ("A, B and C") from `Intl.ListFormat`; sorting by name from an `Intl.Collator` for the interface language.
- **Name matching never depends on the interface language.** Duplicate-folder checks and OPML folder matching use a fixed, locale-independent case fold, so `Inbox` and `INBOX` match whether the interface is English or Turkish.

### 6. Errors are codes, not sentences

- Errors cross the bridge and the library as codes from one closed list (`src/shared/errors.ts`), for example `timeout`, `too-many-redirects`, `private-network`, `not-web-address`, `http` with a status, `not-a-feed`, `network`, `check-failed`, `needs-desktop`, `save-failed`. The plan enumerates the full list from the current sentences.
- `FetchResult.error`, `FeedCheck.error`, OPML invalid-entry reasons and import results carry `{ code, status? }`. Low-level messages (undici's `ENOTFOUND` and similar) map to `network`. The raw text goes to the log, not the screen.
- `Feed.lastError` stores the code (`timeout`, `http:404`) in the existing `last_error` text column, so there is **no migration**. It's translated whenever it's shown, and so changes language with the interface. A stored value that isn't a known code (written before this change) is shown as it is.

### 7. Main process

- Raven builds its own menu bar from a pure, tested `buildMenuTemplate(t, platform, dev)` and rebuilds it on every language change. It keeps the structure of Electron's default menu with translated labels: on macOS the app menu (About, Services, Hide, Hide Others, Show All, Quit), Edit (with Speech), View (Actual Size, Zoom In, Zoom Out, Toggle Full Screen) and Window; on Linux File (Quit), Edit, View and Window. Reload, Force Reload and Toggle Developer Tools appear strictly in development builds (decided), and a test asserts a packaged template contains none of them. Electron's Help menu, which links to electronjs.org, is dropped (decided).
- The OPML open and save dialogs take their title, filter names and default file name from the catalog, in the current language at the time of the call. The startup error box uses the language read at startup.
- Two bridge additions: read the OS's preferred languages, and tell the main process the resolved language. Both follow the existing pattern (type in `src/shared/types.ts`, preload, `ipc.ts`, `backend.ts`, with `dev:web` fallbacks).
- On Linux, the main process passes `--lang=<resolved>` at launch, so Chromium's built-in strings (native `<video>` control tooltips, form validation bubbles) match. Known limitation: those strings and macOS's own menu items (Services, Emoji & Symbols, Start Dictation) follow the OS or launch language and don't switch live.

### 8. Right to left (Arabic)

- `<html lang="ar" dir="rtl">`. A reka-ui `ConfigProvider` passes `dir` to every primitive, and vue-sonner gets `dir`.
- **Layout mirrors.** The sidebar sits at the right edge, the article list in the middle and the reader on the left. Pane widths persist per pane, not per side, so switching direction keeps them. Dividers drag the way the pointer moves (reka's Splitter inverts the delta in RTL). Settings navigation moves to the right.
- **Logical properties only.** Every spacing, alignment, border, radius and inset in renderer components uses logical utilities (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`, `border-s`, `rounded-s`, …), shadcn primitives in `components/ui/` included. Horizontal transforms (switch thumbs, slide-ins) carry an `rtl:` counterpart. A test fails on physical left/right utilities.
- **Mirrored:** direction-bearing icons ("Back to reading", disclosure and submenu chevrons, next and previous arrows, open-in-new); sliders (font size); switches; the OPML import progress bar; unread dots and counts, which move to the row's start and end with the layout; context-menu and submenu placement; arrow-key movement in menus, radio groups, sliders and the import tree.
- **Not mirrored:** audio and video playback controls and their scrubbers (time runs left to right, as in every major player), the play glyph, the Raven mark and wordmark, the search glyph, check marks and clocks. These regions are set `dir="ltr"` and still use logical utilities.
- **Always left to right**, even in Arabic: URLs, host names, file names, cron expressions, proxy host and port fields, the Add Feed address field and code. Inputs for these are `dir="ltr"`.
- **Text that follows its own content:** feed-supplied and reader-supplied text (sidebar feed and folder names, article-row titles and summaries, the article title and body, account names, the search field) gets `dir="auto"`, in every interface language.
- **macOS traffic lights** stay physically top-left (the OS places them). In RTL the leftmost pane is the reader, and its toolbar keeps the traffic-light area clear, so no control sits under them. The sidebar, now on the right, drops its inset. Linux window controls belong to the window manager.

### 9. Typography by script

- Inter stays first in every stack, so Latin, Cyrillic and Greek letters and Western digits are set in Inter in every language, including inside Japanese, Chinese or Arabic sentences.
- After Inter, `:lang()` rules add the platform face for the script, so Han characters get the right regional forms (a Japanese 直 is not a Chinese 直):
  - `ja`: Hiragino Sans, Hiragino Kaku Gothic ProN, Noto Sans CJK JP, Noto Sans JP
  - `zh-CN`: PingFang SC, Noto Sans CJK SC, Noto Sans SC
  - `zh-TW`: PingFang TC, Noto Sans CJK TC, Noto Sans TC
  - `ar`: SF Arabic, Geeza Pro, Noto Sans Arabic, Noto Naskh Arabic
  
  The stacks then fall through to the current `system-ui, sans-serif` tail.
- No fonts are bundled. macOS ships every face above. On Linux, the Noto faces come with the distribution's language support; TRANSLATING.md says so.
- Negative tracking (headline −0.022em, page title −0.015em, title −0.01em) is zeroed for `ja`, `zh-*` and `ar`. Arabic is never letter-spaced. UI chrome uses no italics or `text-transform` on translated strings (Turkish dotted İ, German ß).
- The four UI sizes (12, 13, 14 and 15px) and the 400/500/600 weights stay for every script. All the faces above have those weights on macOS, and Noto has them on Linux. If screenshots show 13px Arabic too tight, the only allowed adjustment is line-height (to a starting value of 1.6 at 12 and 13px), never size.
- Each picker endonym carries its own `lang`, so 日本語 renders in a Japanese face and 繁體中文 in a Traditional one whatever the interface language is, and screen readers pronounce them correctly.
- The reading column keeps `lang="en"` as today, so the interface language never changes article hyphenation. Recording each feed's declared language is deferred.

### 10. Text expansion

German and Russian run 30 to 40% longer than English, and the window can be 960×580 with the sidebar at 12%. The policy:

- **Single-line chrome truncates:** sidebar and Settings navigation rows, the account switcher, the list header title, table headers and select triggers. They end in an ellipsis (at the logical end, so the left edge in RTL), and the full text appears in a tooltip only when it's actually cut.
- **Never truncated:** buttons and segmented controls size to their label. A row of dialog-footer or bulk-bar buttons that runs out of room wraps rather than shrinking or clipping a button. Descriptions, notices, errors, empty states and toasts wrap.
- No fixed pixel width wraps text that gets translated. Widths come from content or from the pane.

### 11. Pseudo-locales and dev preview

- `en-XA` "Pseudo (long)": accented English padded by 40% inside brackets (`[Ṁåŕķ åļļ åš ŕéåð ·····]`). Any text without brackets is untranslated, and a cut-off bracket shows a clipping problem.
- `ar-XB` "Pseudo (RTL)": English laid out right to left, so mirroring can be checked without reading Arabic.
- Both are generated from `en.json` at runtime and exist only in development builds: in the picker under a "Development" label and through the dev preview. A packaged build never lists them.
- New preview parameter: `?lang=<code>` (any of the 15 or the two pseudo-locales), for example `?lang=ar&theme=dark&select=<articleId>`, added to `preview.ts`'s header comment.

### 12. Drafting and reviewing translations

- I (Claude) draft all 14 catalogs from `en.json` once the English strings are extracted, then re-draft any string whose English changes. `TRANSLATING.md` holds:
  - **Status table**, one row per language: drafted by and date, reviewed by and date. All start as "Draft, needs native review". The app shows no draft marker (decided).
  - **Glossary**, one per language, for the core terms: feed, folder, article, unread, favourite, subscribe, account, sync, refresh, import, export, podcast, episode, reading pane, full article and bionic reading. The old app's choice is used where it's idiomatic. For example, de "Favoriten", ja "お気に入り", ru "Избранное". Where it isn't, the glossary records the replacement and why; for example, ar "جعل الكل مقروء" becomes "تعليم الكل كمقروء", and zh-CN "标记全部阅读" becomes "全部标为已读".
  - **Register:** the old app's choice where it made one (German formal "Sie"), otherwise the platform's own convention for that language, recorded per language.
  - **Typography per language:** its own quotation marks and apostrophes (’ in en, fr, it and ca; „…“ in de; «…» in fr, ru and ca; 「…」 in ja and zh-TW; “…” in zh-CN), French non-breaking spaces before `: ; ! ?`, full-width punctuation in CJK, and the Arabic comma ، and question mark ؟. This extends `CLAUDE.md`'s typographic-apostrophe rule to every language.
  - **How to add a string:** English first, all 14 in the same change, then the tests.

## Design brief (from /impeccable shape)

- **Job and audience.** Heavy readers who would rather work in their own language, in the Operate mode the rest of the app uses. The picker is used once or twice, but it must be findable by someone who has switched to a language they can't read. That's why every option is shown in its own language and the list order never changes.
- **Direction.** The incumbent world, "The Quiet Standard", unchanged. No new surface, colour or type size. Localization shows in precision: the right glyph forms, isolated names, labels that breathe.
- **Picker (Settings › Appearance, first group, above Theme).** Group title "Language". Description: "Menus, buttons and messages. Articles stay in the language they were written in." A 36px Select (`components/ui/select`) no wider than 320px.
  - The first item is "System (Deutsch)": "System" in the current language, with the resolved language's endonym in brackets. A separator follows.
  - Then the 15 endonyms in one fixed order for every interface language: Latin-script languages alphabetically, then Cyrillic, Arabic, Japanese, Simplified and Traditional Chinese. That is Català, Deutsch, English, Español, Français, Italiano, Nederlands, Polski, Português (Brasil), Türkçe, Русский, العربية, 日本語, 简体中文, 繁體中文.
  - Each item shows the endonym at 14px in Ink and, after it, the name in the current language at 12px in Muted Ink, hidden when the two are the same.
  - The selected item has the Select's own check. The trigger shows the endonym only.
  - The change applies on select, with no confirm and no toast. The existing Appearance header line already says changes apply straight away.
- **States.** System resolved to English (default); explicit choice; a stored code that's no longer supported, which falls back to System; dev builds with the "Development" pseudo-locale group. A catalog load can't fail in a packaged build (bundled chunks). In `dev:web` a load failure keeps the current language and logs it.
- **RTL and expansion** as in New Behavior 8 to 10. Screenshot set below.
- **DESIGN.md must record:**
  - **Typography:** the script stacks and the zeroed tracking, under a new named rule: "**The Native Script Rule.** Inter sets Latin, Cyrillic and Greek in every language. Japanese, Chinese and Arabic use the platform's own face for that script, chosen by `lang`, never a Chinese face for Japanese. Arabic is never letter-spaced."
  - **Layout:** the mirrored pane order, the traffic-light clearance in RTL, and a new named rule: "**The Mirror Rule.** In right-to-left, layout and direction-bearing icons mirror; time (media playback and scrubbers), brand marks and addresses don't."
  - **Components:** a "Language Picker" entry, and the truncation policy as a named rule: "**The Labels Breathe Rule.** Single-line chrome truncates with an ellipsis and a tooltip; buttons, errors and descriptions never truncate."
  - **Do's and Don'ts:** use logical properties only, never physical left/right; bidi-isolate interpolated names where direction can differ (right-to-left interface or right-to-left content); mark endonyms with their own `lang`; no `text-transform` or letter-spacing on translated strings.
  - **`.impeccable/design.json`:** updated font stacks.

## Tech Stack

Electron 44 (`app.getPreferredSystemLanguages`, `Menu`, `dialog`), Vue 3, TypeScript, Pinia, Tailwind v4 logical utilities and the `rtl:` variant, reka-ui v2 `ConfigProvider`, vue-sonner `dir`, and the platform's `Intl` (PluralRules, DateTimeFormat, RelativeTimeFormat, NumberFormat, DisplayNames, ListFormat, Collator). Vitest and Vue Test Utils. **No new npm dependency.**

## Commands

```
Test (all but db):   npm test
i18n unit tests:     npx vitest run src/shared/i18n
One file:            npx vitest run src/shared/i18n/resolve.test.ts
Database tests:      npm run test:db
Typecheck:           npm run typecheck        (catches unknown catalog keys)
Lint:                npm run lint             (npm run format to fix)
Dev (real app):      npm run dev
Dev (browser):       npm run dev:web  →  http://localhost:5174/?lang=ar&theme=dark
Screenshots:         .claude/skills/impeccable/scripts/impeccable shot <url>   (against dev:web)
```

## Project Structure

```
src/shared/i18n/locales.ts         → the 15 languages: code, endonym, name tag, direction, script, picker order
src/shared/i18n/resolve.ts         → System resolution and the formatting locale (+ resolve.test.ts)
src/shared/i18n/translate.ts       → createTranslator: lookup, {param} with bidi isolation, plurals, English fallback
src/shared/i18n/format.ts          → Intl wrappers: dates, relative times, numbers, durations, sizes, lists, names, collation
src/shared/i18n/pseudo.ts          → dev-only en-XA and ar-XB, generated from en.json
src/shared/i18n/catalogs/*.json    → en.json (source) + 14 translations
src/shared/i18n/catalogs.test.ts   → parity, plural categories, placeholders, typography, untranslated checks
src/shared/i18n/TRANSLATING.md     → status table, glossary, register and typography per language, how to add a string
src/shared/errors.ts               → the closed list of error codes
src/shared/types.ts                → Settings.language; error codes on FetchResult / FeedCheck; two bridge methods
src/main/i18n.ts                   → startup language read, setLanguage handling, main-side t
src/main/menu.ts                   → buildMenuTemplate(t, platform, dev) + install and rebuild (+ menu.test.ts)
src/main/ipc.ts, index.ts, fetch.ts→ translated dialogs and error box; fetch errors as codes; --lang on Linux
src/renderer/src/composables/useI18n.ts → reactive t and formatters; sets <html lang dir>; ConfigProvider dir
src/renderer/src/components/i18n/Trans.vue → sentences with slotted elements
src/renderer/src/components/**     → strings through t(); logical utilities; dir="auto" / dir="ltr" where 8 says
src/renderer/src/components/settings/AppearanceSettings.vue → the Language group
src/renderer/src/lib/*, stores/*   → message descriptors and codes instead of English
src/renderer/src/assets/main.css   → :lang() stacks and tracking
src/renderer/src/dev/preview.ts    → ?lang=
src/renderer/src/i18n.arch.test.ts → no physical left/right utilities; no hard-coded template strings
DESIGN.md, .impeccable/design.json, PRODUCT.md, CLAUDE.md → record the decisions
```

## Code Style

Catalog shape (plural objects keyed by CLDR category, placeholders in braces, typographic punctuation):

```json
{
  "list": {
    "unreadCount": { "one": "{count} unread", "other": "{count} unread" },
    "markAllRead": "Mark all as read"
  },
  "errors": {
    "timeout": "The site took too long to respond.",
    "http": "The site answered with HTTP {status}."
  }
}
```

Translator core: pure, returns rather than throws, platform `Intl` only.

```ts
const NEEDS_ISOLATE =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\u202A-\u202E\u2066-\u2069]/u

function isolate(value: string, dir: 'ltr' | 'rtl'): string {
  const needs = dir === 'rtl' || NEEDS_ISOLATE.test(value)
  const clean = value.replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
  return needs ? `\u2068${clean}\u2069` : clean
}

function fill(template: string, params: Params, locale: string, dir: 'ltr' | 'rtl'): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name]
    if (value === undefined) return `{${name}}`
    const text = typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : value
    return isolate(text, dir)
  })
}

function pick(forms: PluralForms, count: number, locale: LocaleCode): string {
  const category = new Intl.PluralRules(locale).select(count) as keyof PluralForms
  return forms[category] ?? forms.other
}
```

Component use, with logical utilities and no English in the template:

```vue
<template>
  <h2 class="ps-3 text-start text-[15px] font-semibold">{{ t('list.title') }}</h2>
  <span class="tabular-nums">{{ t('list.unreadCount', { count: unread }) }}</span>
  <span dir="auto" class="truncate" :title="feed.title">{{ feed.title }}</span>
</template>
```

## Testing Strategy

Test-first, per `CLAUDE.md`. Main-process and shared tests start with `// @vitest-environment node`.

- **`resolve.test.ts`:** the System table in 2 (exact match, region-to-base, the zh and pt rules, preference order, the English fallback) and the formatting locale (en-US vs en-GB, ar-EG vs ar-AE, an interface language with no matching OS language).
- **`translate.test.ts`:** lookup, missing key falls back to English, `{param}` isolation marks, number params formatted for the locale, all six Arabic categories (0, 1, 2, 3, 11 and 100), Polish and Russian `few` and `many`, Japanese `other`, `<Trans>` slot rendering.
- **`catalogs.test.ts`**, for each of the 14:
  - It has exactly `en.json`'s keys.
  - Every plural object has every category `Intl.PluralRules(locale).resolvedOptions().pluralCategories` lists.
  - It keeps every `{placeholder}` of the English and adds none.
  - It has no straight `'` or `"` in values.
  - A value identical to the English is allowed only from a short allow-list (OPML, RSS, Podcast, …).
- **`format.test.ts`:** list times and long dates per locale (de, ja, ar-EG, en-US, en-GB), relative times, counts with Arabic-Indic and Western digits, durations, locale-independent name folding (the Turkish I).
- **`pseudo.test.ts`:** expansion of at least 35%, brackets, placeholders untouched, RTL wrapper.
- **`menu.test.ts`:** templates for darwin and linux, dev and packaged, in two languages. No Help menu, and DevTools only in dev.
- **Errors:** `fetch.test.ts`, `importRunner.test.ts` and `opml.test.ts` assert codes, not sentences. The shared contract suite (`backendContract.ts`) round-trips a coded `lastError` in both backends (`npm run test:db` covers SQLite), plus a legacy sentence shown verbatim.
- **Settings:** `settings.test.ts` covers `sanitize` of `language`, and the default of `'system'`.
- **Components:**
  - `AppearanceSettings.test.ts`: the Language group lists System plus the 15 in fixed order, with endonyms and `lang` attributes, and a secondary name in the current language. Choosing one updates the setting, `<html lang dir>` and visible text without unmounting.
  - `App` / `useI18n`: an Arabic mount sets `dir="rtl"` and the `ConfigProvider` direction.
  - `Sidebar`: a truncated row carries a `title`.
  - Existing tests run in English and keep asserting the same English text, which is the proof that extraction changed no copy.
- **`i18n.arch.test.ts`:** scans `src/renderer/src/**/*.vue`. It fails on physical left/right utilities, on a horizontal transform without an `rtl:` counterpart, and on static template text or static `label`, `title`, `placeholder`, `aria-label`, `description` or `hint` values containing letters, with a short allow-list (brand, technical tokens).
- **Screenshots (manual, recorded in the plan):** via `dev:web` and `impeccable shot`. The surfaces are:
  - the reader with an article open
  - the list header
  - every Settings section
  - Add Feed (both steps)
  - the OPML import preview and progress
  - the confirm dialogs
  - a toast

  Each is captured in en-XA, de and ru at 960×580 with the sidebar at its minimum and at 1360×860; in ar and ar-XB in light and dark; and in ja and zh-TW at 1360×860. The macOS menu bar and file dialogs are checked once by hand in the real app (`npm run dev`) in de and ar.

## Boundaries

- **Always:**
  - Write the failing test first.
  - Put every new user-facing string in `en.json` and draft all 14 translations in the same change.
  - Use logical utilities.
  - Bidi-isolate interpolated values where their direction can differ from the sentence's (right-to-left interface, or right-to-left content in any language).
  - Keep `dir="ltr"` on addresses and `dir="auto"` on feed and reader text.
  - Keep errors as codes across process and storage boundaries.
  - Update DESIGN.md, `.impeccable/design.json`, PRODUCT.md, CLAUDE.md and TRANSLATING.md.
- **Ask first:**
  - Any npm dependency.
  - Bundling fonts.
  - A schema change or migration (none is planned).
  - Translating or detecting the language of feed content.
  - Changing the menu bar beyond localizing it and the cleanup in 7 (for example adding "Settings…").
  - Changing English copy while extracting it.
- **Never:**
  - Put HTML in a catalog, or render translated text with `v-html`.
  - Build sentences by concatenating translated fragments.
  - Let the interface language change how names are matched or stored.
  - Use physical left/right utilities in renderer components.
  - Show draft translations as reviewed.
  - Weaken or skip an existing test to get green.

## Success Criteria

1. Settings › Appearance opens with a Language group above Theme. It lists "System (<resolved endonym>)" and then the 15 endonyms in the fixed order. Each endonym carries its `lang` and, when it differs, its name in the current language.
2. Choosing a language changes every string on screen without a reload. It keeps the selected article, the list's scroll position, the Settings section and focus, and rebuilds the menu bar.
3. The choice persists. The next launch opens in it, with the window and menu bar already in that language on first paint. An unknown saved value behaves as System.
4. System resolution passes the table in New Behavior 2, including `eu-ES, es-ES` → `es`, `pt-PT` → `pt-BR`, `zh-HK` → `zh-TW` and `ko-KR` → `en`.
5. Every string Raven writes, in both processes, comes from a catalog. The arch test passes, and en-XA screenshots of the listed surfaces show no unbracketed text except feed content, names and the brand.
6. All 14 catalogs pass `catalogs.test.ts`: key parity, plural categories, placeholders, typography and the untranslated allow-list.
7. In English, every existing test passes with its assertions unchanged.
8. Dates, relative times, counts, durations and sizes follow the formatting locale. A list date shows as "12. Nov" in de (the article list drops a trailing period, as it always has; `format.date` itself keeps the platform's "12. Nov."), "11月12日" in ja, "Nov 12" in en-US and "12 Nov" in en-GB. ar-EG uses Arabic-Indic digits ("١٬٢٣٤"); ar-AE and plain ar use Western digits. Numerals stay tabular.
9. A feed's last error shows in the current language and re-translates on a switch. A legacy English `lastError` shows verbatim. Both backends pass the contract case.
10. With a Turkish interface, "Inbox" and "INBOX" are still duplicate folder names, and OPML folder matching gives the same result as in English.
11. In Arabic:
    - `<html dir="rtl" lang="ar">`.
    - The sidebar is on the right and the reader on the left, and dividers follow the pointer.
    - Direction-bearing icons, sliders, switches and progress bars mirror; media controls and scrubbers don't.
    - Addresses, hosts, file names and cron fields render and edit left to right.
    - No control sits under the macOS traffic lights.
    - Arrow keys follow the visual direction in menus, radio groups, sliders and the import tree.
12. An English feed name inside an Arabic sentence, and an Arabic feed name inside an English one, keep the sentence order intact. This is tested on the translator output and seen in screenshots.
13. Japanese renders in a Japanese face, Simplified and Traditional Chinese in their own faces, and Arabic connected with zero letter-spacing, with Latin and digits in Inter. Checked on macOS, and on Linux with Noto installed.
14. At 960×580 with the sidebar at its minimum, en-XA, de and ru show no clipped or overlapping text on the listed surfaces. Cut chrome labels end in an ellipsis with a tooltip. No button, error or description is truncated.
15. The OPML open and save dialogs show translated titles, filter names and default file name. The startup error box is in the launch language.
16. `?lang=<code>` opens any of the 15 or the pseudo-locales in `dev` and `dev:web`. A packaged build's picker lists only the 15.
17. TRANSLATING.md lists the 14 as "Draft, needs native review", with a glossary, register and typography notes per language. DESIGN.md has the three named rules and the Language Picker entry. PRODUCT.md records the decisions and the build status.
18. `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint` pass, with no test weakened.

## Out of Scope (Deferred)

- Native-speaker review of the drafts: tracked in TRANSLATING.md and doesn't block V1.
- Languages beyond the old 15 (Korean, Hebrew, Ukrainian, …): the system takes them as data; each needs a glossary and screenshots.
- Translating feed content: an AI feature, and PRODUCT.md hasn't decided which AI features ship.
- Article language: recording a feed's declared language (`<language>`, `xml:lang`, JSON Feed `language`) for hyphenation and glyph choice in the reading column needs a schema change. V1 keeps today's `lang="en"`.
- Bionic reading on CJK and Arabic article text: it splits on letter runs, which doesn't fit unspaced or cursive scripts. This is existing content behaviour, not interface language.
- Live switching of Chromium's built-in strings and macOS's own menu items, and syncing the in-app choice with macOS's per-app language setting (`AppleLanguages`).
- A separate regional-format override (English interface with German dates).
- A translation platform (Weblate or Crowdin), localized Linux `.desktop` entries, macOS `InfoPlist.strings` (the scaffold's camera and microphone usage strings), installer and updater text.
- A "Settings…" item in the menu bar, and a Language submenu (decided against: the picker lives in Appearance).
- Bundled CJK and Arabic fonts.

## Decisions (from review)

1. Languages: all 15 the old app had translation files for, with Arabic fully right to left in V1.
2. Translations: Claude drafts all 14, reusing the old contributors' terms where idiomatic; a status table marks them "Draft, needs native review"; nothing in the app flags drafts.
3. Picker: Settings › Appearance › Language, first group. No new Settings section and no menu-bar Language menu.

4. Menu bar: Electron's Help menu is dropped, and Reload, Force Reload and Developer Tools exist strictly in development builds, never in a packaged one (decided 2026-11-29).

Decided during the build (2026-11-29, after the Checkpoint A review):

- Bidi isolates are added only where direction can differ (see §4), not around every value.
- "N min ago" and "N h ago" stay as catalog plural messages; English wording doesn't change.
- Spanish addresses the reader informally (tú), not the old app's usted; most copy is impersonal, so only a few sentences are affected (confirmed 2026-11-29).
- Errors travel as codes and are shown through the catalog; two rare English error sentences were merged and raw low-level messages ("fetch failed") became "Couldn’t reach the site." (Task 5, PR #12).

Proposed in this spec, confirmed at approval:

5. No i18n dependency: a shared typed module on platform `Intl`.
6. System follows the OS with the region and script rules in 2, and English as the final fallback.
7. Errors as codes, stored in `last_error` with no migration.
8. Raven's own translated menu bar.
9. Dev-only pseudo-locales en-XA and ar-XB.

## Open Questions

None. The menu bar question is decided (see Decisions, item 4).
