# Spec Delta: Continuous integration (GitHub Actions)

Status: implemented (2026-11-29; results in tasks/plan-ci.md). The only deviation from the first draft is the separate `db-perf` job, decided by the rule in the plan

Original spec: `SPEC.md` (SQLite storage, implemented). This is a new capability, not a change to that design, so it is a delta spec. It inherits the commands, code style and boundaries in `CLAUDE.md`.

## Objective

Run the checks `CLAUDE.md` already requires ("tests, typecheck and lint must all pass before a change is done") automatically on every pull request and on every merge to the default branch, so a broken change is caught by the machine and not by memory.

User: the maintainer (and any contributor) opening PRs against `mrgodhani/raven-reader`.

Done means: opening or updating a PR runs the gates and reports a pass/fail status on the PR; a merge to the default branch runs the same gates; a red gate can be made a required check in branch protection.

## Assumptions (correct me now or I'll proceed with these)

1. **Host is GitHub Actions.** The repo is on GitHub and has no `.github/` yet.
2. **Default branch is `main`** (confirmed). CI runs only for pull requests targeting `main` and for pushes to `main`.
3. **Linux runner only (`ubuntu-latest`) for the gates.** The app targets macOS and Linux, but the code under test is platform-neutral TypeScript plus one native module; a macOS matrix doubles cost for little signal. See Deferred.
4. **Node version is pinned to 22**, matching the version in use here (v22.23.5). `package.json` has no `engines` field and the repo has no `.nvmrc`; CI reads the version from a new `.nvmrc` so local and CI agree.
5. **`npm ci` is the install step.** `postinstall` runs `install-electron && electron-builder install-app-deps`, which downloads the Electron binary and rebuilds `better-sqlite3`. `test:db` needs that binary, so the install must not use `--ignore-scripts`. The Electron download and npm cache are cached between runs.
6. **No display is needed.** `test:db` runs Electron with `ELECTRON_RUN_AS_NODE=1`, so no `xvfb`. This is verified in the first task, not assumed.
7. **No secrets, no packaging, no release or publish step.** CI only verifies.
8. **The performance gates (`src/main/db/perf.test.ts`, 50,000 articles) are timing-sensitive** and were measured on a dedicated container. On shared runners they may flake. Plan: run them in CI and measure; if they flake, split them into a separate non-required job instead of loosening the thresholds (see Boundaries).

## Tech Stack

GitHub Actions; `actions/checkout`, `actions/setup-node` (with npm cache), `actions/cache` for the Electron binary. Actions pinned to a major version tag (SHA pinning is Deferred). No new npm dependencies.

## Commands

The CI jobs run exactly the existing scripts; nothing new is invented.

```
Install:     npm ci
Lint:        npm run lint
Typecheck:   npm run typecheck
Unit tests:  npm test
DB tests:    npm run test:db
Build:       npx electron-vite build
```

## Project Structure

```
.github/workflows/ci.yml   → the one workflow (PR + push to main)
.nvmrc                     → Node version used by CI and local dev
README.md                  → a short "Continuous integration" note + status badge
CLAUDE.md                  → one line saying CI runs the same gates
```

## Workflow shape

- **Triggers:** `pull_request` with `branches: [main]` and `push` with `branches: [main]`. Plus `workflow_dispatch` for manual re-runs.
- **Concurrency:** one run per ref; a new push to a PR cancels the older in-flight run (not on `main`).
- **Permissions:** `contents: read` only.
- **Jobs** (run in parallel, each repeating checkout, setup-node, the Electron cache and `npm ci`, and each with its own check name so each can be required separately):
  1. `lint-and-typecheck`: `npm run lint`, `npm run typecheck`
  2. `unit-tests`: `npm test`
  3. `db-tests`: `npm run test:db -- --exclude src/main/db/perf.test.ts` (Electron's Node, native module)
  4. `db-perf`: `npm run test:db -- src/main/db/perf.test.ts`, the 50,000-article timing gates. **Not a required check** (decision 3; see Decisions).
  5. `build`: `npx electron-vite build` (proves the production bundle still builds)
- **Timeout:** 15 minutes per job, so a hang fails instead of burning minutes.
- **Failure output:** vitest and eslint output goes to the job log; no artifacts are uploaded in V1.

## Code Style

YAML, two-space indent, matching `.editorconfig` and `.prettierrc.yaml`. Prettier already covers the repo (`npm run lint` includes it), so the workflow file is checked by the same lint. Example of the intended style:

```yaml
unit-tests:
  runs-on: ubuntu-latest
  timeout-minutes: 15
  steps:
    - uses: actions/checkout@v4
    - uses: actions/setup-node@v4
      with:
        node-version-file: .nvmrc
        cache: npm
    - run: npm ci
    - run: npm test
```

## Testing Strategy

The workflow is configuration, so it is verified by running it:

- Proof that gates catch failures: on a throwaway branch, one deliberately failing test, one lint error and one type error each turn the matching job red; then they are reverted. (Recorded in `tasks/plan-ci.md`; the throwaway branch is deleted.)
- Proof that the green path is green: the PR that adds the workflow must itself pass every job.
- Proof of speed: record the cold and warm run times; target below.
- Locally, before pushing: run the same four commands in order to confirm they pass on a clean checkout (`git stash -u` or a fresh clone, then `npm ci`).

## Boundaries

- **Always:** run the exact npm scripts from `package.json` (so local and CI can't drift); keep `permissions` minimal; give every job a timeout.
- **Ask first:** adding a macOS runner or an OS matrix; marking a job required in branch protection (that is a GitHub setting, not code, and I can't change it from here); any new action from outside `actions/*`; adding secrets; uploading artifacts.
- **Never:** skip, disable or quarantine a failing test to get green; raise a timing threshold in `perf.test.ts` to make CI pass; use `--ignore-scripts` to dodge the Electron download; use `pull_request_target`; add a release, signing or publish step.

## Success Criteria

1. A PR against `main` shows five checks (`lint-and-typecheck`, `unit-tests`, `db-tests`, `db-perf`, `build`) and all pass on a clean checkout of the current code. The required ones are all but `db-perf`.
2. A push/merge to `main` runs the same checks.
3. A deliberately broken change (failing test, lint error, type error) turns the matching check red, demonstrated once on a throwaway branch.
4. `db-tests` actually executes the database tests under Electron's Node: the log shows the `src/main/db` files running (all but `perf.test.ts`, which runs in `db-perf`), and the job fails if the native module can't load. `db-perf` likewise runs `perf.test.ts` under Electron's Node.
5. A new push to a PR cancels that PR's older run.
6. Warm-cache wall-clock time for a PR run is under 8 minutes; cold under 15. (Targets to be adjusted after the first measurement, then fixed.)
7. Workflow permissions are `contents: read`; no secrets are referenced.
8. `npm run lint` passes with the new files in place.
9. README and CLAUDE.md state that CI runs these gates, and what to do when the `db-perf` timing gates fail.

## Out of Scope (Deferred)

- macOS (and arm64) test matrix: costs 10x Linux minutes; add if a platform-specific bug appears.
- Packaging builds (`build:linux`, `build:mac`), signing and release/publish workflows: no release process is decided yet.
- Dependabot / `npm audit` / CodeQL: valuable, but a separate decision about noise and policy.
- Playwright/Electron end-to-end tests: none exist yet.
- Coverage reporting and thresholds: no coverage bar is defined (candidate for `constraint-driven-development`).
- Pinning actions by commit SHA: do it with Dependabot for actions.
- Changing the vitest/perf thresholds.
- Branch protection / required-check settings: done by the repo owner in GitHub settings.

## Decisions (answers to the open questions, 2026-11-29)

1. CI runs for PRs into `main` and for merges to `main` only, not for PRs aimed at other branches.
2. `build` is a required check (the owner turns that on in branch protection).
3. If the perf gates flake on shared runners, they move to a separate non-required job; thresholds stay as they are. **Applied (2026-11-29):** across five CI runs `search "update guide"` took 54 to 81 ms against its 100 ms limit, and two runs were within 25% of it, so the gates now run as `db-perf`.
4. The README gets a status badge.
