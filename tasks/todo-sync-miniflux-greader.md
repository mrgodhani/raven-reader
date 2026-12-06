# Tasks: Miniflux and Google Reader API (FreshRSS) sync

Plan: `tasks/plan-sync-miniflux-greader.md`. Spec: `spec/SPEC-sync-miniflux-greader.md`.

- Work is test-first.
- Main-process tests start with `// @vitest-environment node`.
- No task adds an npm dependency.
- "Spec n" means behaviour n in the spec; "Pn" means a port change.
- Every checkpoint runs `npm test`, `npm run test:db`, `npm run typecheck` and `npm run lint`, then commits.

## Phase 1: Port delta

- [x] T0: Read FreshRSS's item shape and `ot` rule
  - Acceptance: the plan's "Decisions" records the `toGReader` item keys and the `ot` comparison. Spec 24 is confirmed, or the adapter notes say how it differs.
  - Verify: the notes are in `tasks/plan-sync-miniflux-greader.md`.
  - Files: `tasks/plan-sync-miniflux-greader.md`

- [x] T1: Types, descriptors and the `sync-not-found` error
  - Acceptance:
    - `ProtocolId` is `'feedbin' | 'miniflux' | 'greader'`.
    - A delta change carries an optional `entry` (P1).
    - `ServiceDescriptor.auth` is an object carrying the token header (P5), and `authHint` is added. `defaultTransportFor` reads the header from the descriptor.
    - `sync-not-found` exists, with its message in all 15 catalogs.
    - `normaliseServerUrl` passes its table tests (spec 1).
  - Verify: `npx vitest run src/shared`, then `npm run typecheck`.
  - Files: `src/shared/sync/types.ts`, `src/shared/sync/services.ts`, `src/shared/sync/serverUrl.ts` (+ test), `src/shared/errors.ts`, `src/shared/i18n/catalogs/*.json`, `src/main/sync/service.ts`

- [x] T2: Transport — strategy factory and `send` (P3), write fields (P2)
  - Acceptance:
    - A strategy factory receives a `send` with no credentials, under the same origin rules.
    - `writeToken` merges the strategy's fields into a form body, after the adapter's own fields.
    - Renew-once still holds.
    - No token appears in an error.
  - Verify: `npx vitest run src/main/sync/transport.test.ts src/main/sync/auth`
  - Files: `src/main/sync/transport.ts` (+ test), `src/main/sync/auth/types.ts`, `src/main/sync/protocols/types.ts`

- [x] T3: Engine — insert a delta change's entry (P1)
  - Acceptance:
    - A delta change carrying an unknown entry that is unread or starred is inserted, with its flags.
    - An unknown entry that is read and unstarred is not inserted.
    - A queued local change still wins.
    - Snapshot mode is unchanged.
  - Verify: `npm run test:db -- src/main/sync/engine.test.ts`
  - Files: `src/main/sync/engine.ts`, `src/main/sync/engine.test.ts`, `src/main/sync/testing/fakeProvider.ts` (an option to attach entries to delta changes)

- [x] T4: Contract relaxations (P4)
  - Acceptance:
    - The first run may return extra entries, but only unread or starred ones.
    - For a delta provider, `state(null)` is applied after draining entries.
    - A vanished id is either accepted or gone.
    - A new case: a delta change for an entry outside the window carries `entry`.
    - Feedbin and fake suites pass with no change to their code.
  - Verify: `npx vitest run src/main/sync/providerContract.test.ts src/main/sync/protocols/feedbin`
  - Files: `src/main/sync/providerContract.ts`, `src/main/sync/providerContract.test.ts`

### Checkpoint A: all checks green, commit.

## Phase 2: Miniflux

- [x] T5: Miniflux adapter, mapping and mock server
  - Acceptance:
    - The adapter passes `runProviderContract` against the mock.
    - Fixture tests cover the three first-run phases with resume, the `changed_after` overlap and same-second paging, the `state(null)` baseline, mixed offsets, push bodies (never `/bookmark` or `/star`), `404` or HTML → `sync-not-found` on verify, and the three-request budget.
  - Verify: `npx vitest run src/main/sync/protocols/miniflux`
  - Files: `src/main/sync/protocols/miniflux/{adapter,map,mockMiniflux}.ts`, `miniflux.test.ts`, `__fixtures__/`

- [x] T6: Miniflux wiring, server address and form
  - Acceptance:
    - The registry line and descriptor `protocol: 'miniflux'` are in place.
    - `sync.arch.test.ts` checks Miniflux wire terms.
    - The form saves the normalised address and shows `sync-not-found` in place.
    - Main normalises the address too.
    - Renderer tests are updated, since Miniflux is no longer unsupported. The `unsupported` preview runs on a test descriptor.
  - Verify: `npm test`
  - Files: `src/main/sync/protocols/index.ts`, `src/shared/sync/services.ts`, `src/main/sync/sync.arch.test.ts`, `src/main/sync/accounts.ts`, `AccountsSettings.vue` (+ tests), dev preview

### Checkpoint B: all checks green, commit.

## Phase 3: Google Reader API

- [x] T7: `client-login` strategy
  - Acceptance:
    - The strategy signs in lazily, sends the `GoogleLogin` header, and returns `writeFields` `{ T }`.
    - `onUnauthorized` renews both the session and `T`.
    - A `401` at login is `sync-auth`.
    - The leak checks match `auth.test.ts`.
  - Verify: `npx vitest run src/main/sync/auth`
  - Files: `src/main/sync/auth/clientLogin.ts`, `src/main/sync/auth/auth.test.ts`, `src/main/sync/service.ts`

- [x] T8: Google Reader adapter, mapping and mock server
  - Acceptance:
    - The adapter passes the contract.
    - Fixture tests cover ClientLogin, `T` only on writes, a bad token renewed once, hex ⇄ decimal ids, the `ot` drop rule, continuation, and the five-request budget.
  - Verify: `npx vitest run src/main/sync/protocols/greader`
  - Files: `src/main/sync/protocols/greader/{adapter,map,mockGreader}.ts`, `greader.test.ts`, `__fixtures__/`

- [x] T9: Google Reader wiring
  - Acceptance:
    - The registry line and the FreshRSS descriptor `protocol: 'greader'` with `authHint` are in place.
    - The arch test checks greader wire terms.
    - The form shows the hint on `sync-auth`.
  - Verify: `npm test`
  - Files: `src/main/sync/protocols/index.ts`, `src/shared/sync/services.ts`, `src/main/sync/sync.arch.test.ts`, `AccountsSettings.vue` (+ test), catalogs

### Checkpoint C: all checks green, commit.

## Phase 4: Docs

- [x] T10: PRODUCT.md build status, CLAUDE.md Sync section, and the spec's status line.
  - Verify: read through.
