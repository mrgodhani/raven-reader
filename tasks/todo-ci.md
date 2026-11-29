# Tasks: CI on pull requests and merges

Plan: `tasks/plan-ci.md` · Spec: `SPEC-ci.md`

Sizes: S = 1–2 files, M = 3–5 files.

- [x] **Task 1: Verify the four gates on a clean checkout** (S)
  - Acceptance: in a fresh clone, `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db` and `npx electron-vite build` pass headless; timings recorded in `tasks/plan-ci.md`.
  - Verify: the commands themselves.
  - Files: `tasks/plan-ci.md`

- [x] **Task 2: Add the workflow and `.nvmrc`** (S)
  - Acceptance: `.github/workflows/ci.yml` has the four jobs (`db-perf` was added in Task 4), triggers on PRs into `main` and pushes to `main`, `contents: read`, 15-minute timeouts, concurrency, npm and Electron caches; `.nvmrc` says 22; `npm run lint` passes. Pushed, the PR shows four green checks.
  - Verify: Actions run on the PR; `npm run lint`.
  - Files: `.github/workflows/ci.yml`, `.nvmrc`

- [x] **Task 3: Prove the gates catch failures** (S)
  - Acceptance: on a throwaway branch, a failing test, a lint error and a type error each turn the matching job red and the others stay green; branch and PR removed afterwards; results noted in `tasks/plan-ci.md`.
  - Verify: Actions runs; nothing from this branch reaches `main`.
  - Files: none kept

- [x] **Task 4: Perf stability on shared runners** (S)
  - Acceptance: three runs of `db-tests` recorded; the decision rule applied; if triggered, `perf.test.ts` runs in a non-required `db-perf` job and `db-tests` excludes it, thresholds untouched.
  - Verify: Actions runs; `npm run test:db` still runs everything locally.
  - Files: `.github/workflows/ci.yml`, `tasks/plan-ci.md`, maybe a vitest config/script

- [x] **Task 5: Docs and badge** (S)
  - Acceptance: README has the CI badge and a short note (what runs, how to run it locally, how to mark checks required, what to do if perf gates fail); CLAUDE.md says CI runs the same gates; `SPEC-ci.md` status set to implemented.
  - Verify: `npm run lint`; badge renders on the PR.
  - Files: `README.md`, `CLAUDE.md`, `SPEC-ci.md`
