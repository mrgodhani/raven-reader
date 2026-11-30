# Plan: Interface languages (i18n)

Spec: `SPEC-i18n.md` (approved 2026-11-29). Task list: `tasks/todo-i18n.md`. Saved beside the earlier plans (`plan.md`, `plan-ci.md`, `plan-feed-discovery.md`), which are left untouched.

## What the code showed (affects the order)

- Strings are spread over 23 components and 10 TS modules, and TS modules return English (`saveErrors.ts`, `cron.ts`, `opmlImport.ts`, `importRunner.ts`, `library.ts`, `accounts.ts`). Those modules must return descriptors or take `t` before the components that show them can be converted.
- Errors are English sentences at three layers: `fetch.ts` → `FeedCheck`/`importRunner` → `Feed.lastError` (stored in `feeds.last_error`). The code change has to run through all three together, or typecheck breaks halfway.
- `libraryIpc.ts` rebuilds every argument from known fields, so a coded `lastError` still passes as a string; no validator change is needed, but the contract suite must pin it.
- `lib/time.ts` already takes a `locale`, so formatting is a small change; the English literals ("Yesterday", "just now") are the work.
- `libraryStore` and `opml.ts` use `localeCompare()` and `toLocaleLowerCase()` with no locale. Name folding must become fixed before the interface language can vary, or Turkish changes which folders count as duplicates.
- reka-ui's Splitter, menus, Select, Slider and RadioGroup read `dir` from `ConfigProvider`; vue-sonner takes `dir`. Nothing has to be rewritten for key handling, only wired.
- About 100 physical left/right utilities in 33 component files, including shadcn primitives in `components/ui/`. The conversion is mechanical but wide, so it is split into batches, each with its own screenshot check.
- `index.ts` builds the window before any settings read, and the app has no custom menu. Both change in Phase D, and the main process must read `language` from `settings.json` before it builds either.
- Existing tests assert English text. They are the safety net for extraction: after each extraction task they pass unchanged.

## Architecture decisions

- **Shared module** `src/shared/i18n/`, no dependency (spec §4). Catalogs are JSON and `en.json` is the source of truth for typed keys.
- **Reactive layer** `useI18n()` in the renderer holds the resolved locale, `t`, formatters, `dir`. Components never import catalogs directly.
- **Descriptors, not sentences, in lib and stores.** A module that today returns English returns `{ key, params }` (type `Message`); the component calls `t(message)`. Where a module needs the string at once (toasts raised from a store), it takes `t` from `useI18n()`.
- **Extraction enrols files in the arch test as it goes.** `i18n.arch.test.ts` has an enrolled-files list that grows per task, so each task proves its own files are clean and Task 19 turns the list into a glob.
- **Each extraction task drafts all 14 catalogs for its new keys** (spec Boundaries). The catalog parity test is on from Task 2, so a task can't merge with a gap.
- **Pseudo-locales come before extraction** so every extraction task can be looked at in en-XA and ar-XB as it lands.

## Dependency graph

```
locales table + resolve (1) ── translator + en catalog + format (2) ── settings.language + useI18n (3)
                                                                        ├── bridge: OS languages, setLanguage (4)
                                                                        ├── Language picker + pseudo + ?lang (7) ── all extraction (8–12)
error codes through fetch/check/lastError (5)  ───────────────────────────┤
name folding fixed (6)  ──────────────────────────────────────────────────┘
extraction (8–12) ── main-process strings: menu, dialogs, --lang (13, 14)   [needs 4]
extraction (8–12) ── logical utilities (15, 16, 17) ── RTL behaviour (18)   [15–17 independent of 8–12; run after so one pass touches each file]
typography (19)  [independent after 3]
arch tests glob + docs + screenshots (20, 21, 22)
```

Parallelisable once Task 3 lands: {4}, {5, 6}, {19}. Extraction tasks 8 to 12 touch disjoint files. I'll run everything in order anyway (one session, one reviewer).

## Phases and checkpoints

**Phase A, foundations (Tasks 1 to 4).** Locales table and resolution, translator and formatting, the setting and `useI18n`, the bridge. Checkpoint: `npm test`, `test:db`, typecheck, lint green; the app looks identical, and `<html lang>` follows the setting.

**Phase B, data hygiene (Tasks 5 and 6).** Error codes end to end; fixed name folding. Checkpoint: criteria 9 and 10 pass; no user-visible change in English except that stored errors now go through the catalog.

**Phase C, picker and extraction (Tasks 7a, 7b, 8, 9a, 9b, 9c and 10 to 12; Task 9 was split like Task 7, and 9c is the toolbar overflow found in the 9b screenshots).** Task 7 was split in two when the Checkpoint A review added pseudo-locale types, an awaited `?lang=` and `Trans`. The picker with pseudo-locales, then the strings, area by area. Checkpoint: criteria 1 to 3, 5 to 8 and 12 pass; en-XA screenshots show no unbracketed text; all existing tests pass unchanged (criterion 7).

**Phase D, main process (Tasks 13 and 14).** Menu bar, dialogs, startup language. Checkpoint: criteria 3 (first paint), 15 and the menu tests; one manual check in the real app.

**Phase E, right to left (Tasks 15 to 18).** Logical utilities in three batches, then the Arabic behaviour. Checkpoint: criterion 11 and 12 in ar and ar-XB screenshots, light and dark.

**Phase F, type and close (Tasks 19 to 22).** Script stacks; the enforced arch tests; documents; the full screenshot matrix and real-app check. Checkpoint: all 18 success criteria.

## Subagents and models

Tasks are delegated to subagents with the model matched to difficulty: **Opus** for complex tasks (2 translator core, 5 error codes end to end, 13 menu and startup language, 18 Arabic behaviour), **Sonnet** for standard tasks (1, 3, 4, 7 to 12, 14, 19 to 22), **Haiku** for simple mechanical ones (6 name folding, 15 to 17 logical utilities). `tasks/todo-i18n.md` names the agent per task and holds the rules: the main session orchestrates and reruns every check itself; translation drafting fans out one Sonnet subagent per language group using the glossary Opus writes in Task 8; each checkpoint gets an Opus read-only review; a task that fails twice moves up a model. Parallel subagents are used only for the tasks marked independent above.

## Risks

| Risk | Mitigation |
|---|---|
| Extraction changes English copy by accident | Existing tests keep asserting the English text and run unchanged after every extraction task; the catalog value is copied from the template, never retyped. |
| Drafted translations are wrong or stiff | Spec decision: marked "Draft, needs native review" in `TRANSLATING.md`; glossary and register written before the first batch (Task 8), old contributors' terms reused; catalog tests catch structural errors only, so wording review stays a stated limitation. |
| Arabic plurals, Polish and Russian `few`/`many` mis-drafted | `catalogs.test.ts` requires every category `Intl.PluralRules` lists, per language. |
| RTL conversion misses a spot, or mirrors something that must not mirror | Arch test fails on physical utilities; mirroring list and not-mirrored list from spec §8 become component tests; ar and ar-XB screenshots per batch. |
| shadcn primitives in `components/ui/` carry physical utilities and are regenerated by the CLI | Convert in place and note it in `CLAUDE.md`; the arch test also scans `components/ui/` so a regeneration is caught. |
| Live switching leaves a stale string (cached `computed`, string built at import time) | The arch test forbids module-level translated constants (descriptors only); a component test switches language mid-mount and asserts no English remains in en-XA. |
| Main process reads `settings.json` before it is safe | Reads are synchronous, wrapped, fall back to System on any error; test with a missing and a corrupt file. |
| Menu rebuild on every switch flickers or drops focus on macOS | Rebuild via `Menu.setApplicationMenu` only when the resolved language changes; checked once by hand. |
| Fonts missing on Linux make CJK or Arabic fall to tofu | Stacks end in `system-ui, sans-serif`; `TRANSLATING.md` names the Noto packages; checked on Linux if a machine is at hand, otherwise recorded as not exercised. |
| Chromium's built-in strings don't switch live | Accepted in the spec; `--lang` at launch on Linux, documented as a known limit. |

## Out of scope

As in the spec: native review of drafts, more languages, translating feed content, per-feed article language, bionic reading on CJK and Arabic, live switching of Chromium and macOS system strings, regional-format override, translation platform, installer strings, a "Settings…" menu item, bundled fonts.

## Success criteria

Mapped to tasks in `tasks/todo-i18n.md`: 1 and 2 (picker, live switch): Tasks 3, 7. 3 (persistence, first paint): Tasks 3, 13. 4 (System table): Task 1. 5 (every string from a catalog): Tasks 8 to 12, 20. 6 (catalogs): Task 2 onward. 7 (existing tests unchanged): every extraction task. 8 (formats): Task 2, 9. 9 (errors): Task 5. 10 (Turkish folding): Task 6. 11 and 12 (Arabic): Tasks 15 to 18. 13 (scripts): Task 19. 14 (expansion): Tasks 8 to 12 and 22. 15 (dialogs): Task 14. 16 (preview, pseudo): Task 7. 17 (docs): Task 21. 18: the four commands, after every task.
