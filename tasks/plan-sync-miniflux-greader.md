# Implementation Plan: Miniflux and Google Reader API (FreshRSS) sync

Source spec: `spec/SPEC-sync-miniflux-greader.md` (a delta on `spec/SPEC-service-sync.md`). Tasks: `tasks/todo-sync-miniflux-greader.md`.

## Overview

Two adapters on the existing sync engine: Miniflux REST (delta state) and the Google Reader API (snapshot state, behind the FreshRSS row). They need a small port delta (P1–P5), which lands first, so each adapter is then only its own folder, one registry line and one descriptor change.

## Decisions taken when planning (2026-12-06)

The reader asked to plan and implement without answering the spec's open questions, so the spec's own defaults apply, except where a default needed approval:

1. **Plain http: not in V1.** The spec lists it under "Ask first", so user servers stay https only. Allowing it for LAN hosts stays an open question.
2. **Task 0 runs first.** FreshRSS's `Entry::toGReader` and `FreshRSS_Search` are read before the greader fixtures are written. Any difference stays inside the adapter.
3. **Smoke checks stay open** (criterion 14), as Feedbin's does.
4. **Miniflux's "All" category is a folder,** mirroring the service.
5. **`sync-not-found` takes no parameter.** Error messages are rendered from the code alone (`errorMessage`), so the sentence names "the service", not the product.

## T0 findings: FreshRSS edge, read 2026-12-06

Sources: `app/Models/Entry.php` `toGReader`, `app/Models/EntryDAO.php`, `p/api/greader.php`.

- **An item in `compat` mode:**
  - `id`: `tag:google.com,2005:reader/item/` followed by 16 lower-case hex digits (`dec2hex` of the entry id, zero-padded).
  - `crawlTimeMsec` and `timestampUsec` are strings. `published` is an integer, in seconds.
  - `title` is a string. `canonical` and `alternate` are each `[{ href }]`.
  - `categories` always holds `…/state/com.google/reading-list`, plus `…/read` and `…/starred` when they apply, plus `user/-/label/<name>`.
  - `origin` is `{ streamId: 'feed/<id>', htmlUrl, title }`.
  - `summary.content` holds the content. There is no `content` key in `compat` mode.
  - `author` is present only when non-empty.
  - `enclosure` is `[{ href, type, length? }]`, and `type` may be `''`.
- **`ot`** becomes `setMinDate` (`e.id >= ot·10⁶`, which is the entry's insertion time in microseconds, inclusive) or `setMinModifiedDate` (`lastModified >= ot`). The adapter drops items with `crawlTimeMsec < ot·1000`, so either branch is safe. Inclusive means a repeat on a boundary second, which the engine dedupes.
- **Order and continuation:** `r=o` orders by `e.id ASC`. The continuation is the last item's decimal id; the server re-sends that boundary item and skips it itself.
- Spec 24 is confirmed, with `summary.content` as the content field.

## Architecture notes

- **Contract relaxations (P4)** are the only change to shared tests. Feedbin and `fakeProvider` must pass the relaxed suite with no change to their own code.
- **The delta baseline.** `fakeProvider.state(null)` keeps returning the whole state: a baseline may carry changes, so it still passes. The contract now drains entries into the view before applying `state(null)`.
- **P1 in the engine:** after `provider.state`, for a delta answer, insert each change's `entry` the account lacks when the change leaves it unread or starred, then reconcile as today. It is one more transaction in step 4, with no new step.
- **P2 and P3 in the transport:**
  - `SyncTransportOptions.auth` also accepts a factory, `(send) => AuthStrategy`. `send` is an unauthenticated request over the same origin, limits, proxy and signal.
  - `writeToken: true` merges `await auth.writeFields?.()` into a form body.
  - Both are internal to `src/main/sync/`.
- **The Miniflux mock clock:** an entry's `changed_at` is derived from the `MockAccount` log (the last sequence that touched it), as `start + seq` seconds. Sequences then map onto Miniflux's second-granularity times, with ties where the real server has them.
- **The greader mock** serves `MockAccount` with decimal ids. The long-form hex id appears only in `stream/contents` items, as on FreshRSS.

## Task list

See `tasks/todo-sync-miniflux-greader.md`.

- Phase 1, port delta: T0 (read FreshRSS), T1 (types, descriptors, errors), T2 (transport and auth), T3 (engine P1), T4 (contract P4).
- Checkpoint A.
- Phase 2, Miniflux: T5 (adapter and mock), T6 (wiring, server address, UI, i18n).
- Checkpoint B.
- Phase 3, Google Reader: T7 (`client-login`), T8 (adapter and mock), T9 (wiring).
- Checkpoint C.
- Phase 4: T10 (docs).
- Final check.

## Risks and mitigations

| Risk                                                           | Impact | Mitigation                                                                                                 |
| -------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------- |
| Doc-derived fixtures differ from real servers                  | Med    | Shape checks fail as `sync-bad-response`, never guesses. Smoke check criterion 14 stays open in this plan. |
| FreshRSS `ot` matches the modified date, so old items reappear | Low    | The adapter drops items crawled before `ot`, and the engine dedupes by id.                                 |
| Miniflux `changed_after` ties at one second across pages       | Med    | 60 s overlap; offset fallback within one second; mock produces ties.                                       |
| A large first-run unread phase on Miniflux                     | Low    | Pages of 250 under the 20 MB cap; the cursor is saved per page, so it resumes.                             |
| A write token or session leaking through an adapter            | High   | `T` is added by the transport; leak tests cover the strategy, the errors and the request log.              |

## Smoke check (manual, not CI)

- [ ] A real Miniflux account syncs. A read and a star made in Raven appear on the server, and the other way round.
- [ ] The same for a real FreshRSS account.

## Open questions

- Plain http for LAN servers (spec Open question 1) is still unanswered; V1 ships https only.
