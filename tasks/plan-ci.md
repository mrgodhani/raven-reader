# Implementation Plan: CI on pull requests and merges

Source spec: `SPEC-ci.md` (approved). Tasks are in `tasks/todo-ci.md`.

## Overview

Add one GitHub Actions workflow that runs lint, typecheck, unit tests, database tests and the production build for PRs into `main` and pushes to `main`. The risky parts are the Electron/native-module install and the timing-sensitive perf tests, so they are proven first, on a branch, before the full workflow and docs are written.

## Architecture Decisions

- **One workflow, five jobs** (`lint-and-typecheck`, `unit-tests`, `db-tests`, `db-perf`, `build`; `db-perf` was added by the Task 4 rule below) so each is its own required check and a failure names its cause. Each job installs on its own: simpler than sharing `node_modules` between jobs, and the npm and Electron caches keep it fast.
- **Scripts, not reimplementations.** Jobs call the `package.json` scripts only.
- **`.nvmrc` = 22** feeds `setup-node`, so local and CI agree.
- **Electron binary cached** (`~/.cache/electron`), keyed on `package-lock.json`.
- **Triggers:** `pull_request` and `push`, both `branches: [main]`; `workflow_dispatch`; concurrency cancels superseded PR runs only.
- **Perf gates:** run inside `db-tests` first (applied in Task 4: they now run as `db-perf`). Decision rule, fixed now so it isn't argued later: if they fail or are within 25% of their limit on any of three consecutive runs, move `perf.test.ts` to a `db-perf` job (not required) and keep the rest of `db-tests` required. Thresholds are never edited.

## Dependency order

```
1 Verify locally (clean clone, four commands, timings)
        │
2 Workflow + .nvmrc, pushed to the PR branch ──→ 3 Prove the gates catch failures (throwaway branch)
        │
4 Perf stability: three runs, apply the decision rule
        │
5 Docs: README badge + CI note, CLAUDE.md line, README, CLAUDE.md and spec status
```

Tasks 3 and 4 are independent once 2 is green and can run in either order.

## Risks and mitigations

| Risk                                                              | Mitigation                                                                                                            |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `install-electron` download blocked or slow on the runner         | Cache it; if it fails, read the log and fix the cache key, never `--ignore-scripts`                                   |
| `better-sqlite3` ABI mismatch between plain Node and Electron     | `postinstall` rebuilds for Electron; `unit-tests` excludes `src/main/db`, `db-tests` uses Electron's Node, as locally |
| Perf tests flake on shared runners                                | Decision rule above                                                                                                   |
| `electron-vite build` needs something absent on a headless runner | Task 1 runs it in a clean clone first                                                                                 |
| Can't make checks "required" from here                            | Owner does it in Settings → Branches; documented in the PR                                                            |
| A throwaway failing branch triggers noise                         | Branch is deleted; the PR for it is closed unmerged                                                                   |

## Checkpoints

- After Task 2: the PR shows four green checks (five after Task 4 adds `db-perf`).
- After Tasks 3–4: failures proven red; perf decision recorded here.
- After Task 5: `npm run lint` passes; PR ready to merge.

## Task 1 results (fresh clone of this branch on latest main, Node 22.23.5, headless)

All gates pass: `npm ci` 19 s, lint 8 s, typecheck 10 s, `npm test` 17 s, `npm run test:db` 20 s (perf gates included), `electron-vite build` 2 s. Electron binary cache lives at `~/.cache/electron`.

## Task 2 results

First run on the PR (cold caches, run 46302054698): all four checks green. `build` 37 s, `db-tests` 58 s (perf gates passed), `lint-and-typecheck` 59 s, `unit-tests` 84 s; about 1.5 min wall-clock, well inside the 8 / 15 minute targets.

## Task 3 results (throwaway PRs #3, #4, #5, now closed)

Each break turned only its own job red; the other jobs on that PR stayed green.

| PR  | Break                                | Red                  | Green                                     |
| --- | ------------------------------------ | -------------------- | ----------------------------------------- |
| #3  | failing test                         | `unit-tests`         | `lint-and-typecheck`, `db-tests`, `build` |
| #4  | `debugger` statement (`no-debugger`) | `lint-and-typecheck` | `unit-tests`, `db-tests`, `build`         |
| #5  | `string` assigned to `number`        | `lint-and-typecheck` | `unit-tests`, `db-tests`, `build`         |

The three `ci-proof/*` branches could not be deleted from here (the proxy returned 403 on branch deletion), so the owner needs to delete them. Nothing from them reached `main`.

## Task 4 results (perf stability)

Five `db-tests` runs (two on PR #2, three on the proof PRs, which share the same database code) all passed. Timing of the closest gate, `search "update guide"` (limit 100 ms): 77.7, 73.6, 72.7, 54.1 and 80.8 ms. Two runs were within 25% of the limit, so the decision rule applies: the gates moved to a separate `db-perf` job and are not a required check. `db-tests` runs the other 88 tests (`--exclude src/main/db/perf.test.ts`); `db-perf` runs the 22 perf tests. Both were checked locally (88 + 22 = 110, the same total as before). Thresholds are unchanged and `npm run test:db` still runs everything. Other gates had wide margins (metadata + counts 45 to 65 ms against 200 ms; first pages 0.4 to 12 ms against 50 ms). "Mark everything read" has no timing assertion (2.6 to 3.4 s here).
